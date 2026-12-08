import {
  DEFAULT_OBJECTIVE_WEIGHTS,
  type AffectedOrderDelta,
  type CustomerOrder,
  type DisruptionEvent,
  type FactoryWorkspaceState,
  type MaintenanceWindow,
  type ObjectiveWeights,
  type OrderMaterialRequirement,
  type OrderPriority,
  type OvertimeWindow,
  type PriorityOverride,
  type RecoveryCandidateResult,
  type RecoveryStrategyType,
  type ScheduledOperation,
  type ScheduleRunResult,
  type ScoreBreakdown,
  type SimulationScenario,
} from '../../types/domain';
import { expandShiftCalendars, mergeIntervals } from '../scheduler/calendar';
import { generateProductionSchedule } from '../scheduler/engine';

const MS_PER_HOUR = 3_600_000;

export interface DisruptionValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validates one or more disruption events before simulation.
 */
export function validateDisruption(
  events: DisruptionEvent[],
  workspace: FactoryWorkspaceState,
): DisruptionValidationResult {
  const errors: string[] = [];
  if (events.length === 0) {
    errors.push('At least one disruption event is required.');
    return { valid: false, errors };
  }

  for (const ev of events) {
    if (
      ev.disruptionType === 'MACHINE_BREAKDOWN' ||
      ev.disruptionType === 'MACHINE_MAINTENANCE'
    ) {
      if (!ev.affectedMachineId) {
        errors.push(`Disruption "${ev.description || ev.disruptionType}" must select a machine.`);
      } else if (!workspace.machines.some((m) => m.id === ev.affectedMachineId)) {
        errors.push(`Selected machine (${ev.affectedMachineId}) was not found.`);
      }
      const s = Date.parse(ev.startAt);
      const e = Date.parse(ev.endAt);
      if (Number.isNaN(s) || Number.isNaN(e) || e <= s) {
        errors.push(`Breakdown/maintenance end time must be after start time.`);
      }
    } else if (ev.disruptionType === 'MATERIAL_DELAY') {
      if (!ev.affectedMaterialId) {
        errors.push('Material delay event must specify an affected material.');
      }
      if (!ev.revisedArrivalAt || Number.isNaN(Date.parse(ev.revisedArrivalAt))) {
        errors.push('Material delay event must provide a valid revised arrival timestamp.');
      }
    } else if (ev.disruptionType === 'SHIFT_SHORTAGE') {
      if (!ev.affectedShiftId && !ev.affectedMachineId) {
        errors.push('Shift shortage must target an affected shift or machine.');
      }
      const s = Date.parse(ev.startAt);
      const e = Date.parse(ev.endAt);
      if (Number.isNaN(s) || Number.isNaN(e) || e <= s) {
        errors.push('Shift shortage end time must be after start time.');
      }
    } else if (ev.disruptionType === 'URGENT_ORDER') {
      if (!ev.urgentOrder) {
        errors.push('Urgent order disruption requires order details.');
      } else {
        if (ev.urgentOrder.quantity <= 0) {
          errors.push('Urgent order quantity must be positive.');
        }
        if (Number.isNaN(Date.parse(ev.urgentOrder.requestedDueAt))) {
          errors.push('Urgent order must have a valid requested delivery date.');
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Produces a non-mutated scenario workspace overlay applying all disruption events
 * (merging overlapping downtime intervals to avoid duplicates).
 */
export function applyDisruption(
  workspace: FactoryWorkspaceState,
  events: DisruptionEvent[],
  anchorTimeMs: number,
): {
  maintenanceWindows: MaintenanceWindow[];
  orders: CustomerOrder[];
  orderMaterialRequirements: OrderMaterialRequirement[];
  addedDowntimeMachineIds: Set<string>;
} {
  const maintenanceWindows: MaintenanceWindow[] = [...workspace.maintenanceWindows];
  const orders: CustomerOrder[] = [...workspace.orders];
  const orderMaterialRequirements: OrderMaterialRequirement[] = workspace.orderMaterialRequirements.map(
    (r) => ({ ...r }),
  );
  const addedDowntimeMachineIds = new Set<string>();

  for (const ev of events) {
    if (
      (ev.disruptionType === 'MACHINE_BREAKDOWN' ||
        ev.disruptionType === 'MACHINE_MAINTENANCE') &&
      ev.affectedMachineId
    ) {
      addedDowntimeMachineIds.add(ev.affectedMachineId);
      maintenanceWindows.push({
        id: `disruption-mw-${ev.id}`,
        factoryId: workspace.factory.id,
        machineId: ev.affectedMachineId,
        title: ev.description || `${ev.disruptionType.replace('_', ' ')}`,
        startAt: ev.startAt,
        endAt: ev.endAt,
        type: ev.disruptionType === 'MACHINE_MAINTENANCE' ? 'MAINTENANCE' : 'DOWNTIME',
      });
    } else if (ev.disruptionType === 'SHIFT_SHORTAGE') {
      // Represent shift-capacity shortage as unavailable working intervals for machines on that shift
      const targetMachineIds = ev.affectedMachineId
        ? [ev.affectedMachineId]
        : ev.affectedShiftId
          ? workspace.machineShiftAssignments
              .filter((a) => a.shiftId === ev.affectedShiftId)
              .map((a) => a.machineId)
          : [];

      const evStartMs = Date.parse(ev.startAt);
      const evEndMs = Date.parse(ev.endAt);
      const horizonDays = Math.max(
        1,
        Math.ceil((evEndMs - evStartMs) / 86_400_000) + 2,
      );

      for (const machineId of targetMachineIds) {
        const machine = workspace.machines.find((m) => m.id === machineId);
        if (!machine) continue;
        addedDowntimeMachineIds.add(machineId);

        if (ev.affectedShiftId) {
          // Only block windows belonging to the affected shift inside [evStartMs, evEndMs]
          const shiftOnly = workspace.shifts.filter((s) => s.id === ev.affectedShiftId);
          const expanded = expandShiftCalendars(
            machine,
            shiftOnly,
            workspace.machineShiftAssignments,
            evStartMs,
            horizonDays,
            workspace.factory.timezone,
          );
          for (const iv of expanded.continuousWindows) {
            const s = Math.max(iv.startMs, evStartMs);
            const e = Math.min(iv.endMs, evEndMs);
            if (e > s) {
              maintenanceWindows.push({
                id: `shift-shortage-${ev.id}-${machineId}-${s}`,
                factoryId: workspace.factory.id,
                machineId,
                title: ev.description || 'Shift Capacity Shortage',
                startAt: new Date(s).toISOString(),
                endAt: new Date(e).toISOString(),
                type: 'DOWNTIME',
              });
            }
          }
        } else {
          maintenanceWindows.push({
            id: `shift-shortage-${ev.id}-${machineId}`,
            factoryId: workspace.factory.id,
            machineId,
            title: ev.description || 'Shift Capacity Shortage',
            startAt: ev.startAt,
            endAt: ev.endAt,
            type: 'DOWNTIME',
          });
        }
      }
    } else if (ev.disruptionType === 'MATERIAL_DELAY' && ev.affectedMaterialId && ev.revisedArrivalAt) {
      const targetOrderIds = new Set(ev.affectedOrderIds ?? []);
      const existingMatched = orderMaterialRequirements.filter(
        (r) =>
          r.materialId === ev.affectedMaterialId &&
          (targetOrderIds.size === 0 || targetOrderIds.has(r.orderId)),
      );

      if (existingMatched.length > 0) {
        for (const req of existingMatched) {
          req.availableQuantity = Math.min(req.availableQuantity, Math.max(0, req.requiredQuantity - 1));
          req.expectedArrivalAt = ev.revisedArrivalAt;
        }
      } else if (targetOrderIds.size > 0) {
        // Attach a simulated material requirement to the targeted orders
        for (const orderId of targetOrderIds) {
          orderMaterialRequirements.push({
            id: `sim-mat-${ev.id}-${orderId}`,
            orderId,
            materialId: ev.affectedMaterialId,
            requiredQuantity: 100,
            availableQuantity: 0,
            expectedArrivalAt: ev.revisedArrivalAt,
            createdAt: new Date(anchorTimeMs).toISOString(),
          });
        }
      }
    } else if (ev.disruptionType === 'URGENT_ORDER' && ev.urgentOrder) {
      const urgentOrderId = `urgent-${ev.id}`;
      orders.push({
        id: urgentOrderId,
        factoryId: workspace.factory.id,
        orderNumber: ev.urgentOrder.orderNumber,
        customerName: ev.urgentOrder.customerName,
        productId: ev.urgentOrder.productId,
        quantity: ev.urgentOrder.quantity,
        orderDate: new Date(anchorTimeMs).toISOString(),
        requestedDueAt: ev.urgentOrder.requestedDueAt,
        priority: ev.urgentOrder.priority,
        status: 'CONFIRMED',
        notes: `Simulated urgent order: ${ev.description}`,
        createdAt: new Date(anchorTimeMs).toISOString(),
        updatedAt: new Date(anchorTimeMs).toISOString(),
      });
    }
  }

  // Deduplicate/merge overlapping maintenance windows per machine cleanly
  const byMachine = new Map<string, MaintenanceWindow[]>();
  for (const mw of maintenanceWindows) {
    const list = byMachine.get(mw.machineId) ?? [];
    list.push(mw);
    byMachine.set(mw.machineId, list);
  }

  const dedupedMaintenance: MaintenanceWindow[] = [];
  for (const [machineId, list] of byMachine.entries()) {
    const merged = mergeIntervals(
      list.map((mw) => ({ startMs: Date.parse(mw.startAt), endMs: Date.parse(mw.endAt) })),
      false,
    );
    merged.forEach((iv, idx) => {
      const source = list.find(
        (mw) => Date.parse(mw.startAt) <= iv.startMs && Date.parse(mw.endAt) >= iv.startMs,
      );
      dedupedMaintenance.push({
        id: source?.id ?? `merged-mw-${machineId}-${idx}`,
        factoryId: workspace.factory.id,
        machineId,
        title: source?.title ?? 'Downtime / Maintenance',
        startAt: new Date(iv.startMs).toISOString(),
        endAt: new Date(iv.endMs).toISOString(),
        type: source?.type ?? 'DOWNTIME',
      });
    });
  }

  return {
    maintenanceWindows: dedupedMaintenance,
    orders,
    orderMaterialRequirements,
    addedDowntimeMachineIds,
  };
}

/**
 * Identifies operations in the baseline schedule directly impacted by the disruption events
 * (overlapping machine downtime, delayed material order, or downstream of an impacted operation).
 */
export function identifyAffectedOperations(
  baselineOps: ScheduledOperation[],
  events: DisruptionEvent[],
): ScheduledOperation[] {
  const directlyAffectedOrderSeq = new Map<string, number>();

  for (const op of baselineOps) {
    if (op.status === 'COMPLETED') continue;
    for (const ev of events) {
      if (
        (ev.disruptionType === 'MACHINE_BREAKDOWN' ||
          ev.disruptionType === 'MACHINE_MAINTENANCE' ||
          ev.disruptionType === 'SHIFT_SHORTAGE') &&
        ev.affectedMachineId &&
        op.machineId === ev.affectedMachineId &&
        op.startAt &&
        op.endAt
      ) {
        const s = Date.parse(op.startAt);
        const e = Date.parse(op.endAt);
        const es = Date.parse(ev.startAt);
        const ee = Date.parse(ev.endAt);
        if (s < ee && e > es) {
          const prevSeq = directlyAffectedOrderSeq.get(op.orderId) ?? Infinity;
          directlyAffectedOrderSeq.set(op.orderId, Math.min(prevSeq, op.sequenceNumber));
        }
      } else if (ev.disruptionType === 'MATERIAL_DELAY') {
        if (!ev.affectedOrderIds || ev.affectedOrderIds.length === 0 || ev.affectedOrderIds.includes(op.orderId)) {
          directlyAffectedOrderSeq.set(op.orderId, 1);
        }
      }
    }
  }

  return baselineOps.filter((op) => {
    if (op.status === 'COMPLETED') return false;
    const minSeq = directlyAffectedOrderSeq.get(op.orderId);
    return minSeq !== undefined && op.sequenceNumber >= minSeq;
  });
}

/**
 * Computes order-by-order completion & feasibility delta between a baseline schedule and a candidate schedule.
 */
export function identifyAffectedOrders(
  baselineSchedule: ScheduleRunResult,
  candidateSchedule: ScheduleRunResult,
): AffectedOrderDelta[] {
  const baseMap = new Map(baselineSchedule.orderFeasibilities.map((f) => [f.orderId, f]));
  const deltas: AffectedOrderDelta[] = [];

  for (const cand of candidateSchedule.orderFeasibilities) {
    const base = baseMap.get(cand.orderId);
    const baseEnd = base?.plannedCompletionAt ? Date.parse(base.plannedCompletionAt) : null;
    const candEnd = cand.plannedCompletionAt ? Date.parse(cand.plannedCompletionAt) : null;

    let delayDeltaHours = 0;
    if (baseEnd !== null && candEnd !== null) {
      delayDeltaHours = Number(((candEnd - baseEnd) / MS_PER_HOUR).toFixed(2));
    } else if (baseEnd !== null && candEnd === null) {
      delayDeltaHours = 999; // became unschedulable
    }

    const statusChanged = !base || base.feasibilityStatus !== cand.feasibilityStatus;
    if (Math.abs(delayDeltaHours) >= 0.05 || statusChanged) {
      deltas.push({
        orderId: cand.orderId,
        orderNumber: cand.orderNumber,
        customerName: cand.customerName,
        productName: cand.productName,
        priority: cand.priority,
        requestedDueAt: cand.requestedDueAt,
        baselineCompletionAt: base?.plannedCompletionAt ?? null,
        revisedCompletionAt: cand.plannedCompletionAt,
        baselineStatus: base?.feasibilityStatus ?? 'ON_TIME',
        revisedStatus: cand.feasibilityStatus,
        delayDeltaHours,
      });
    }
  }

  return deltas.sort((a, b) => b.delayDeltaHours - a.delayDeltaHours || a.priority - b.priority);
}

/**
 * Counts how many previously planned operations changed machine or scheduled start time vs baseline.
 */
function countScheduleChanges(
  baselineOps: ScheduledOperation[],
  candidateOps: ScheduledOperation[],
): number {
  const baseMap = new Map(
    baselineOps.map((op) => [`${op.orderId}:${op.routeOperationId}`, op]),
  );
  let changes = 0;
  for (const cop of candidateOps) {
    if (cop.status === 'COMPLETED') continue;
    const bop = baseMap.get(`${cop.orderId}:${cop.routeOperationId}`);
    if (!bop) continue;
    if (bop.machineId !== cop.machineId || bop.startAt !== cop.startAt) {
      changes++;
    }
  }
  return changes;
}

/**
 * Auto-suggests targeted overtime windows on constrained or disrupted machines
 * for Strategy B & D when the user has not entered manual overtime windows.
 */
export function buildDefaultRecoveryOvertime(
  workspace: FactoryWorkspaceState,
  events: DisruptionEvent[],
  anchorTimeMs: number,
): OvertimeWindow[] {
  const targetMachineIds = new Set<string>();
  for (const ev of events) {
    if (ev.affectedMachineId) targetMachineIds.add(ev.affectedMachineId);
  }

  // Also include alternate compatible machines for the disrupted machines
  for (const machineId of [...targetMachineIds]) {
    const machine = workspace.machines.find((m) => m.id === machineId);
    if (!machine) continue;
    for (const other of workspace.machines) {
      if (
        other.id !== machine.id &&
        other.isActive &&
        other.capabilities.some((cap) => machine.capabilities.includes(cap))
      ) {
        targetMachineIds.add(other.id);
      }
    }
  }

  // If urgent order or material delay without a specific machine, add OT to CNC machines
  if (targetMachineIds.size === 0) {
    workspace.machines
      .filter((m) => m.isActive && (m.machineCode.startsWith('CNC') || m.machineCode.startsWith('DRILL')))
      .slice(0, 2)
      .forEach((m) => targetMachineIds.add(m.id));
  }

  const windows: OvertimeWindow[] = [];
  // Add 4-hour late-evening / Sunday overtime windows over the next 3 days
  const firstDayBase = anchorTimeMs;
  for (const machineId of targetMachineIds) {
    const machine = workspace.machines.find((m) => m.id === machineId);
    if (!machine) continue;

    // Determine end of disruption or start of next evening
    const latestDisruptionEnd = events
      .filter((e) => e.affectedMachineId === machineId)
      .reduce((max, e) => Math.max(max, Date.parse(e.endAt)), firstDayBase);

    const startBase = Math.max(firstDayBase, latestDisruptionEnd);
    for (let d = 0; d < 3; d++) {
      // 22:00 to 02:00 IST (16:30 UTC to 20:30 UTC) — clean 4h extra night overtime block
      const dayUtc = new Date(startBase + d * 86_400_000);
      const otStart = Date.UTC(
        dayUtc.getUTCFullYear(),
        dayUtc.getUTCMonth(),
        dayUtc.getUTCDate(),
        16,
        30,
        0,
        0,
      );
      const otEnd = otStart + 4 * MS_PER_HOUR;
      if (otEnd > anchorTimeMs) {
        windows.push({
          id: `auto-ot-${machine.machineCode}-${d}`,
          machineId: machine.id,
          startAt: new Date(otStart).toISOString(),
          endAt: new Date(otEnd).toISOString(),
          overtimeCostPerHour: machine.overtimeCostPerHour,
        });
      }
    }
  }

  return windows;
}

/**
 * Auto-suggests priority overrides for late or at-risk high-value orders when none provided.
 */
export function buildDefaultPriorityOverrides(
  disruptedSchedule: ScheduleRunResult,
): PriorityOverride[] {
  const lateOrders = disruptedSchedule.orderFeasibilities
    .filter((f) => f.feasibilityStatus === 'LATE' || f.feasibilityStatus === 'AT_RISK')
    .sort((a, b) => Date.parse(a.requestedDueAt) - Date.parse(b.requestedDueAt));

  const overrides: PriorityOverride[] = [];
  for (const order of lateOrders.slice(0, 2)) {
    if (order.priority > 1) {
      overrides.push({ orderId: order.orderId, newPriority: 1 });
    }
  }
  return overrides;
}

/**
 * Calculates transparent, deterministic objective score for a recovery candidate.
 */
export function calculateRecoveryScore(
  candidateSchedule: ScheduleRunResult,
  incrementalTotalCost: number | null,
  changedOperationCount: number,
  weights: ObjectiveWeights,
): ScoreBreakdown {
  const unscheduledScore = Number(
    (candidateSchedule.metrics.unscheduledOperations * weights.unscheduledOperationPenalty).toFixed(2),
  );
  const weightedTardinessScore = Number(
    (
      candidateSchedule.metrics.totalWeightedTardiness * weights.weightedTardinessPenaltyPerHour
    ).toFixed(2),
  );
  const incrementalCostScore =
    incrementalTotalCost !== null && incrementalTotalCost > 0
      ? Number(
          ((incrementalTotalCost / 1000) * weights.incrementalCostPenaltyPerThousand).toFixed(2),
        )
      : 0;
  const scheduleChurnScore = Number(
    (changedOperationCount * weights.scheduleChangePenaltyPerOp).toFixed(2),
  );

  return {
    unscheduledScore,
    weightedTardinessScore,
    incrementalCostScore,
    scheduleChurnScore,
    totalScore: Number(
      (
        unscheduledScore +
        weightedTardinessScore +
        incrementalCostScore +
        scheduleChurnScore
      ).toFixed(2),
    ),
  };
}

/**
 * Runs the full DisruptionOS simulation and evaluates all 6 recovery candidates:
 * 1. BASELINE
 * 2. DISRUPTED (unmitigated — disrupted machine ops wait for repair on their baseline machine)
 * 3. ALTERNATIVE_MACHINE (Strategy A — reroute eligible operations to compatible alternate machines)
 * 4. OVERTIME (Strategy B — temporary overtime windows without alternate machine rerouting if applicable, or on constrained machines)
 * 5. REPRIORITIZATION (Strategy C — order priority adjustments)
 * 6. COMBINED (Strategy D — alternative machines + overtime + reprioritization)
 */
export function runDisruptionRecoverySimulation(params: {
  scenarioId: string;
  scenarioName: string;
  description: string;
  workspace: FactoryWorkspaceState;
  baselineSchedule: ScheduleRunResult;
  events: DisruptionEvent[];
  customOvertimeWindows?: OvertimeWindow[];
  customPriorityOverrides?: PriorityOverride[];
  weights?: ObjectiveWeights;
  anchorTimeMs: number;
  createdBy: string;
}): SimulationScenario {
  const {
    scenarioId,
    scenarioName,
    description,
    workspace,
    baselineSchedule,
    events,
    anchorTimeMs,
    createdBy,
  } = params;
  const weights = params.weights ?? workspace.objectiveWeights ?? DEFAULT_OBJECTIVE_WEIGHTS;

  const disruptedOverlay = applyDisruption(workspace, events, anchorTimeMs);
  const affectedOps = identifyAffectedOperations(baselineSchedule.operations, events);

  // Lock baseline machine assignments for the "unmitigated DISRUPTED" run so the manager
  // sees the real impact BEFORE actively reallocating to alternate machines.
  const lockedBaselineMachines: Record<string, string> = {};
  for (const op of baselineSchedule.operations) {
    if (op.machineId && op.status === 'PLANNED') {
      lockedBaselineMachines[`${op.orderId}:${op.routeOperationId}`] = op.machineId;
    }
  }

  // Filter fixed operations: preserve COMPLETED and IN_PROGRESS unless an in-progress op directly overlaps breakdown
  const preservedFixedOps = workspace.fixedOperations.filter((op) => {
    if (op.status === 'COMPLETED') return true;
    return op.status === 'IN_PROGRESS' || op.isFrozen;
  });

  const baseCostTotal =
    baselineSchedule.metrics.hasCompleteCostData &&
    baselineSchedule.metrics.estimatedOperatingCost !== null
      ? baselineSchedule.metrics.estimatedOperatingCost +
        (baselineSchedule.metrics.estimatedOvertimeCost ?? 0)
      : null;

  const runVariant = (
    strategy: RecoveryStrategyType,
    label: string,
    strategyDesc: string,
    opts: {
      allowAlternates: boolean;
      overtimeWindows: OvertimeWindow[];
      priorityOverrides: PriorityOverride[];
    },
  ): RecoveryCandidateResult => {
    const priorityMap: Record<string, OrderPriority> = {};
    for (const ov of opts.priorityOverrides) {
      priorityMap[ov.orderId] = ov.newPriority;
    }

    const schedule = generateProductionSchedule({
      runId: `${scenarioId}-${strategy.toLowerCase()}`,
      runType: strategy === 'DISRUPTED' ? 'DISRUPTION' : 'RECOVERY',
      scenarioId,
      anchorTimeMs,
      factory: workspace.factory,
      shifts: workspace.shifts,
      machines: workspace.machines,
      machineShiftAssignments: workspace.machineShiftAssignments,
      maintenanceWindows: disruptedOverlay.maintenanceWindows,
      products: workspace.products,
      routes: workspace.routes,
      routeOperations: workspace.routeOperations,
      routeOperationMachines: workspace.routeOperationMachines,
      materials: workspace.materials,
      orders: disruptedOverlay.orders,
      orderMaterialRequirements: disruptedOverlay.orderMaterialRequirements,
      fixedOperations: preservedFixedOps,
      overtimeWindows: opts.overtimeWindows,
      priorityOverrides: priorityMap,
      lockedMachineAssignments: opts.allowAlternates ? undefined : lockedBaselineMachines,
    });

    const changedOperationCount = countScheduleChanges(
      baselineSchedule.operations,
      schedule.operations,
    );
    const affectedOrders = identifyAffectedOrders(baselineSchedule, schedule);
    const delayAddedVsBaselineHours = Number(
      affectedOrders
        .filter((o) => o.delayDeltaHours > 0 && o.delayDeltaHours < 900)
        .reduce((sum, o) => sum + o.delayDeltaHours, 0)
        .toFixed(2),
    );

    const candOpCost = schedule.metrics.estimatedOperatingCost;
    const candOtCost = schedule.metrics.estimatedOvertimeCost;
    const candTotalCost =
      schedule.metrics.hasCompleteCostData && candOpCost !== null
        ? candOpCost + (candOtCost ?? 0)
        : null;

    const incrementalOperatingCost =
      candOpCost !== null && baselineSchedule.metrics.estimatedOperatingCost !== null
        ? Number((candOpCost - baselineSchedule.metrics.estimatedOperatingCost).toFixed(2))
        : null;
    const incrementalTotalCost =
      candTotalCost !== null && baseCostTotal !== null
        ? Number((candTotalCost - baseCostTotal).toFixed(2))
        : null;

    const scoreBreakdown = calculateRecoveryScore(
      schedule,
      incrementalTotalCost,
      changedOperationCount,
      weights,
    );

    return {
      strategy,
      label,
      description: strategyDesc,
      schedule,
      overtimeWindows: opts.overtimeWindows,
      priorityOverrides: opts.priorityOverrides,
      changedOperationCount,
      incrementalOperatingCost,
      overtimeCost: candOtCost,
      incrementalTotalCost,
      delayAddedVsBaselineHours,
      affectedOrders,
      scoreBreakdown,
      rank: 0,
      isRecommended: false,
    };
  };

  // 1. Baseline reference candidate
  const baselineCandidate: RecoveryCandidateResult = {
    strategy: 'BASELINE',
    label: 'Original Baseline',
    description: 'Pre-disruption production schedule preserved for comparison.',
    schedule: baselineSchedule,
    overtimeWindows: [],
    priorityOverrides: [],
    changedOperationCount: 0,
    incrementalOperatingCost: 0,
    overtimeCost: baselineSchedule.metrics.estimatedOvertimeCost,
    incrementalTotalCost: 0,
    delayAddedVsBaselineHours: 0,
    affectedOrders: [],
    scoreBreakdown: calculateRecoveryScore(baselineSchedule, 0, 0, weights),
    rank: 0,
    isRecommended: false,
  };

  // 2. Disrupted (no recovery intervention)
  const disruptedCandidate = runVariant(
    'DISRUPTED',
    'Disrupted (No Recovery)',
    'Unmitigated impact: affected operations remain queued on their original machines until capacity returns.',
    {
      allowAlternates: false,
      overtimeWindows: [],
      priorityOverrides: [],
    },
  );

  // Build overtime and reprioritization inputs (custom if supplied, otherwise auto-generated)
  const overtimeWindows =
    params.customOvertimeWindows && params.customOvertimeWindows.length > 0
      ? params.customOvertimeWindows
      : buildDefaultRecoveryOvertime(workspace, events, anchorTimeMs);

  const priorityOverrides =
    params.customPriorityOverrides && params.customPriorityOverrides.length > 0
      ? params.customPriorityOverrides
      : buildDefaultPriorityOverrides(disruptedCandidate.schedule);

  // 3. Strategy A: Alternative Machine Allocation
  const altMachineCandidate = runVariant(
    'ALTERNATIVE_MACHINE',
    'Strategy A: Alternative Machine',
    'Reroutes eligible remaining operations across compatible alternate machines without adding overtime.',
    {
      allowAlternates: true,
      overtimeWindows: [],
      priorityOverrides: [],
    },
  );

  // 4. Strategy B: Overtime Scheduling
  const overtimeCandidate = runVariant(
    'OVERTIME',
    'Strategy B: Overtime Capacity',
    'Adds temporary scenario-only overtime windows on constrained machines while preserving machine assignments.',
    {
      allowAlternates: false,
      overtimeWindows,
      priorityOverrides: [],
    },
  );

  // 5. Strategy C: Order Reprioritization
  const reprioCandidate = runVariant(
    'REPRIORITIZATION',
    'Strategy C: Order Reprioritization',
    'Elevates delivery-critical and tight-deadline orders in the scheduling queue to minimize weighted tardiness.',
    {
      allowAlternates: false,
      overtimeWindows: [],
      priorityOverrides,
    },
  );

  // 6. Strategy D: Combined Recovery
  const combinedCandidate = runVariant(
    'COMBINED',
    'Strategy D: Combined Recovery',
    'Combines alternative machine allocation, temporary overtime capacity, and order reprioritization.',
    {
      allowAlternates: true,
      overtimeWindows,
      priorityOverrides,
    },
  );

  // Rank actionable recovery options (excluding BASELINE from winner selection, but including DISRUPTED so we never recommend a worse plan)
  const actionable = [
    disruptedCandidate,
    altMachineCandidate,
    overtimeCandidate,
    reprioCandidate,
    combinedCandidate,
  ];

  actionable.sort((a, b) => {
    // 1. Prioritize fewest unscheduled operations
    const unschedDiff =
      a.schedule.metrics.unscheduledOperations - b.schedule.metrics.unscheduledOperations;
    if (unschedDiff !== 0) return unschedDiff;
    // 2. Lowest composite objective score
    const scoreDiff = a.scoreBreakdown.totalScore - b.scoreBreakdown.totalScore;
    if (Math.abs(scoreDiff) > 0.01) return scoreDiff;
    // 3. Lowest weighted tardiness
    const tardyDiff =
      a.schedule.metrics.totalWeightedTardiness - b.schedule.metrics.totalWeightedTardiness;
    if (Math.abs(tardyDiff) > 0.01) return tardyDiff;
    // 4. Fewest schedule changes
    return a.changedOperationCount - b.changedOperationCount;
  });

  actionable.forEach((cand, idx) => {
    cand.rank = idx + 1;
    cand.isRecommended = idx === 0;
  });

  const recommended = actionable[0];
  const decisionExplanation = explainRecoveryDecision(
    disruptedCandidate,
    recommended,
    workspace.factory.currency,
  );

  return {
    id: scenarioId,
    factoryId: workspace.factory.id,
    scenarioName,
    description,
    primaryDisruptionType: events[0].disruptionType,
    events,
    overtimeWindows,
    priorityOverrides,
    objectiveWeights: weights,
    status: 'ANALYZED',
    baselineScheduleRunId: baselineSchedule.id,
    recommendedStrategy: recommended.strategy,
    selectedRecoveryStrategy: recommended.strategy,
    decisionExplanation,
    affectedOperationIds: affectedOps.map((op) => op.id),
    candidates: [
      baselineCandidate,
      disruptedCandidate,
      altMachineCandidate,
      overtimeCandidate,
      reprioCandidate,
      combinedCandidate,
    ],
    createdBy,
    createdAt: new Date(anchorTimeMs).toISOString(),
  };
}

/**
 * Generates a transparent, calculation-backed explanation of why the heuristic ranked a strategy first.
 */
export function explainRecoveryDecision(
  disrupted: RecoveryCandidateResult,
  recommended: RecoveryCandidateResult,
  currency: string,
): string {
  const tardyReduction = Number(
    (
      disrupted.schedule.metrics.totalWeightedTardiness -
      recommended.schedule.metrics.totalWeightedTardiness
    ).toFixed(1),
  );
  const lateReduction =
    disrupted.schedule.metrics.lateOrders - recommended.schedule.metrics.lateOrders;
  const unschedReduction =
    disrupted.schedule.metrics.unscheduledOperations -
    recommended.schedule.metrics.unscheduledOperations;

  const costNote =
    recommended.incrementalTotalCost === null
      ? 'Financial cost impact is omitted because hourly operating or overtime rates are incomplete.'
      : recommended.incrementalTotalCost > 0
        ? `Estimated incremental cost is ${currency} ${recommended.incrementalTotalCost.toLocaleString('en-IN')} (${recommended.schedule.metrics.totalOvertimeHours.toFixed(1)}h overtime).`
        : `Requires no incremental operating or overtime cost (${currency} 0 extra).`;

  if (recommended.strategy === 'DISRUPTED') {
    return `No recovery intervention improved the heuristic objective score over the unmitigated disrupted schedule (weighted tardiness ${disrupted.schedule.metrics.totalWeightedTardiness.toFixed(1)}, ${disrupted.schedule.metrics.lateOrders} late orders). ${costNote}`;
  }

  const improvements: string[] = [];
  if (unschedReduction > 0) {
    improvements.push(`restores ${unschedReduction} unscheduled operation${unschedReduction === 1 ? '' : 's'}`);
  }
  if (lateReduction > 0) {
    improvements.push(`recovers ${lateReduction} late order${lateReduction === 1 ? '' : 's'} back on schedule`);
  }
  if (tardyReduction > 0) {
    improvements.push(`reduces weighted tardiness by ${tardyReduction} priority-hours`);
  }

  const summary =
    improvements.length > 0
      ? improvements.join(', ')
      : `achieves the lowest heuristic penalty score (${recommended.scoreBreakdown.totalScore.toFixed(0)} vs ${disrupted.scoreBreakdown.totalScore.toFixed(0)})`;

  return `${recommended.label} ranks #1 under the configured heuristic weights: it ${summary}, modifying ${recommended.changedOperationCount} planned operation allocations. ${costNote} Note: this ranking is produced by a deterministic finite-capacity heuristic, not an exact global solver.`;
}
