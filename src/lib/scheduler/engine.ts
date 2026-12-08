import {
  PRIORITY_WEIGHTS,
  type ActionableInsight,
  type CustomerOrder,
  type Factory,
  type FactoryWorkspaceState,
  type FeasibilityStatus,
  type Machine,
  type MachineShiftAssignment,
  type MachineUtilizationMetric,
  type MaintenanceWindow,
  type Material,
  type OrderFeasibility,
  type OrderMaterialRequirement,
  type OrderPriority,
  type OvertimeWindow,
  type Product,
  type ProductionRoute,
  type PromiseDecision,
  type RouteOperation,
  type RouteOperationMachine,
  type ScheduledOperation,
  type ScheduleMetrics,
  type ScheduleRunResult,
  type Shift,
} from '../../types/domain';
import {
  calculateOvertimeOverlapMinutes,
  expandShiftCalendars,
  findEarliestAvailableSlot,
  mergeIntervals,
  subtractUnavailableIntervals,
  sumIntervalMinutes,
  type TimeInterval,
} from './calendar';

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

export interface ScheduleInput {
  runId: string;
  runType: 'BASELINE' | 'WHAT_IF' | 'DISRUPTION' | 'RECOVERY';
  scenarioId?: string | null;
  anchorTimeMs: number;
  factory: Factory;
  shifts: Shift[];
  machines: Machine[];
  machineShiftAssignments: MachineShiftAssignment[];
  maintenanceWindows: MaintenanceWindow[];
  products: Product[];
  routes: ProductionRoute[];
  routeOperations: RouteOperation[];
  routeOperationMachines: RouteOperationMachine[];
  materials: Material[];
  orders: CustomerOrder[];
  orderMaterialRequirements: OrderMaterialRequirement[];
  fixedOperations?: ScheduledOperation[];
  overtimeWindows?: OvertimeWindow[];
  /** Optional map of orderId -> overridden priority (used in scenario reprioritization) */
  priorityOverrides?: Record<string, OrderPriority>;
  /**
   * Optional map of `${orderId}:${routeOperationId}` -> forced machineId
   * Used by DisruptionOS baseline-disrupted model to show impact before alternative-machine rerouting.
   */
  lockedMachineAssignments?: Record<string, string>;
  /** Include DRAFT orders when evaluating a specific proposed order */
  includeOrderIds?: string[];
  /** Metrics aggregation window in days (defaults to 7 days from anchor) */
  metricsWindowDays?: number;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface OperationInstance {
  orderId: string;
  orderNumber: string;
  productId: string;
  productName: string;
  quantity: number;
  priority: OrderPriority;
  requestedDueMs: number;
  orderDateMs: number;
  routeOperation: RouteOperation;
  setupDurationMinutes: number;
  runDurationMinutes: number;
  totalDurationMinutes: number;
  compatibleMachines: Array<{ machine: Machine; preferenceRank: number }>;
  materialReadyMs: number;
  materialBlockingReasons: string[];
  hasUnresolvableMaterialBlock: boolean;
  fixedOperation?: ScheduledOperation;
}

/**
 * Calculates exact processing duration in integer minutes:
 * SETUP TIME + Math.round(ORDER QUANTITY * RUN TIME PER UNIT)
 */
export function calculateOperationDuration(
  setupTimeMinutes: number,
  runTimeMinutesPerUnit: number,
  quantity: number,
): { setupDurationMinutes: number; runDurationMinutes: number; totalDurationMinutes: number } {
  const setup = Math.max(0, Math.round(setupTimeMinutes));
  const run = Math.max(0, Math.round(quantity * runTimeMinutesPerUnit));
  return {
    setupDurationMinutes: setup,
    runDurationMinutes: run,
    totalDurationMinutes: setup + run,
  };
}

/**
 * Validates scheduling input for structural integrity and surfaces clear errors/warnings.
 */
export function validateScheduleInput(input: ScheduleInput): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!input.factory || !input.factory.id) {
    errors.push('Factory configuration is missing.');
  }
  if (!Number.isFinite(input.anchorTimeMs)) {
    errors.push('Scheduling anchor timestamp is invalid.');
  }
  if (input.factory && (input.factory.planningHorizonDays < 1 || input.factory.planningHorizonDays > 365)) {
    errors.push('Planning horizon must be between 1 and 365 days.');
  }

  for (const shift of input.shifts) {
    if (shift.weekdays.length === 0) {
      warnings.push(`Shift "${shift.name}" has no active weekdays configured.`);
    }
    if (shift.startMinute < 0 || shift.startMinute > 1439 || shift.endMinute < 0 || shift.endMinute > 1439) {
      errors.push(`Shift "${shift.name}" has invalid start or end minute values.`);
    }
  }

  // Verify unique sequence numbers per route
  const routeSeqMap = new Map<string, Set<number>>();
  for (const op of input.routeOperations) {
    if (!op.isActive) continue;
    const set = routeSeqMap.get(op.routeId) ?? new Set<number>();
    if (set.has(op.sequenceNumber)) {
      errors.push(
        `Duplicate sequence number ${op.sequenceNumber} detected in route ${op.routeId}.`,
      );
    }
    set.add(op.sequenceNumber);
    routeSeqMap.set(op.routeId, set);
  }

  for (const order of input.orders) {
    if (order.status === 'CANCELLED') continue;
    if (order.quantity <= 0 || !Number.isFinite(order.quantity)) {
      errors.push(`Order ${order.orderNumber} has invalid quantity (${order.quantity}).`);
    }
    if (Number.isNaN(Date.parse(order.requestedDueAt))) {
      errors.push(`Order ${order.orderNumber} has an invalid requested delivery date.`);
    }
  }

  if (input.machines.filter((m) => m.isActive && m.status !== 'INACTIVE').length === 0) {
    warnings.push('No active machines are configured in this factory.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Selects the best compatible machine for an operation:
 * 1. Must be active and possess requiredCapability
 * 2. Evaluate earliest possible completion time in continuous free windows
 * 3. Tie-break by preferenceRank ascending, then machineCode ascending (stable deterministic)
 */
export function selectBestCompatibleMachine(
  compatibleMachines: Array<{ machine: Machine; preferenceRank: number }>,
  machineFreeWindows: Map<string, TimeInterval[]>,
  machineOvertimeIntervals: Map<string, TimeInterval[]>,
  releaseMs: number,
  durationMinutes: number,
  forcedMachineId?: string,
): {
  machine: Machine;
  preferenceRank: number;
  startMs: number;
  endMs: number;
  overtimeMinutes: number;
} | null {
  let best: {
    machine: Machine;
    preferenceRank: number;
    startMs: number;
    endMs: number;
    overtimeMinutes: number;
  } | null = null;

  const candidates = forcedMachineId
    ? compatibleMachines.filter((c) => c.machine.id === forcedMachineId)
    : compatibleMachines;

  for (const candidate of candidates) {
    const freeWindows = machineFreeWindows.get(candidate.machine.id) ?? [];
    const otIntervals = machineOvertimeIntervals.get(candidate.machine.id) ?? [];
    const slot = findEarliestAvailableSlot(freeWindows, releaseMs, durationMinutes, otIntervals);
    if (!slot) continue;

    if (
      !best ||
      slot.endMs < best.endMs ||
      (slot.endMs === best.endMs && candidate.preferenceRank < best.preferenceRank) ||
      (slot.endMs === best.endMs &&
        candidate.preferenceRank === best.preferenceRank &&
        candidate.machine.machineCode.localeCompare(best.machine.machineCode) < 0)
    ) {
      best = {
        machine: candidate.machine,
        preferenceRank: candidate.preferenceRank,
        startMs: slot.startMs,
        endMs: slot.endMs,
        overtimeMinutes: slot.overtimeMinutes,
      };
    }
  }

  return best;
}

/**
 * Classifies delivery feasibility for a single order based on scheduled operations,
 * risk buffer, and blocking constraints. Never classifies partially scheduled orders as ON_TIME.
 */
export function calculateDeliveryFeasibility(
  order: CustomerOrder,
  productName: string,
  priority: OrderPriority,
  orderOps: ScheduledOperation[],
  totalRouteOpsCount: number,
  riskBufferHours: number,
  materialConstraints: string[],
  hasMissingRoute: boolean,
  hasMissingMachinesOrShifts: boolean,
): OrderFeasibility {
  const requestedDueMs = Date.parse(order.requestedDueAt);
  const scheduledOps = orderOps.filter(
    (op) => op.status !== 'UNSCHEDULED' && op.status !== 'BLOCKED' && op.startAt && op.endAt,
  );
  const unscheduledOps = orderOps.filter(
    (op) => op.status === 'UNSCHEDULED' || op.status === 'BLOCKED',
  );

  const totalProductionMinutes = orderOps.reduce((sum, op) => sum + op.totalDurationMinutes, 0);
  const totalWaitingMinutes = scheduledOps.reduce((sum, op) => sum + op.waitingMinutes, 0);

  const machineConstraints = unscheduledOps
    .map((op) => op.blockingReason)
    .filter((r): r is string => Boolean(r));

  // Identify bottleneck operation (longest waiting time or longest duration)
  let bottleneckMachineCode: string | null = null;
  if (scheduledOps.length > 0) {
    const sorted = [...scheduledOps].sort(
      (a, b) => b.waitingMinutes - a.waitingMinutes || b.totalDurationMinutes - a.totalDurationMinutes,
    );
    bottleneckMachineCode = sorted[0].machineCode;
  }

  if (hasMissingRoute || totalRouteOpsCount === 0) {
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      productId: order.productId,
      productName,
      quantity: order.quantity,
      priority,
      requestedDueAt: order.requestedDueAt,
      earliestStartAt: null,
      plannedCompletionAt: null,
      slackHours: null,
      hoursLate: 0,
      allocatedOperations: 0,
      totalOperations: 0,
      unscheduledOperations: 0,
      totalProductionMinutes: 0,
      totalWaitingMinutes: 0,
      materialConstraints,
      machineConstraints: ['No active production route configured for this product.'],
      bottleneckMachineCode: null,
      feasibilityStatus: 'NO_CAPACITY',
      decision: 'INSUFFICIENT_CAPACITY_DATA',
      explanation: `Cannot calculate delivery feasibility because "${productName}" has no active production route.`,
    };
  }

  const allAllocated = unscheduledOps.length === 0 && scheduledOps.length === totalRouteOpsCount;

  if (!allAllocated) {
    const firstReason =
      machineConstraints[0] ||
      materialConstraints[0] ||
      'Capacity exhausted within the configured planning horizon.';
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      productId: order.productId,
      productName,
      quantity: order.quantity,
      priority,
      requestedDueAt: order.requestedDueAt,
      earliestStartAt:
        scheduledOps.length > 0
          ? new Date(Math.min(...scheduledOps.map((o) => Date.parse(o.startAt!)))).toISOString()
          : null,
      plannedCompletionAt: null,
      slackHours: null,
      hoursLate: 0,
      allocatedOperations: scheduledOps.length,
      totalOperations: totalRouteOpsCount,
      unscheduledOperations: unscheduledOps.length,
      totalProductionMinutes,
      totalWaitingMinutes,
      materialConstraints,
      machineConstraints,
      bottleneckMachineCode,
      feasibilityStatus: 'NO_CAPACITY',
      decision: hasMissingMachinesOrShifts
        ? 'INSUFFICIENT_CAPACITY_DATA'
        : 'DEADLINE_CANNOT_BE_MET',
      explanation: `Only ${scheduledOps.length} of ${totalRouteOpsCount} operations could be scheduled. ${firstReason}`,
    };
  }

  const startMs = Math.min(...scheduledOps.map((o) => Date.parse(o.startAt!)));
  const endMs = Math.max(...scheduledOps.map((o) => Date.parse(o.endAt!)));
  const slackHours = Number(((requestedDueMs - endMs) / MS_PER_HOUR).toFixed(2));
  const hoursLate = slackHours < 0 ? Number(Math.abs(slackHours).toFixed(2)) : 0;

  let feasibilityStatus: FeasibilityStatus;
  let decision: PromiseDecision;
  let explanation: string;

  if (slackHours < 0) {
    feasibilityStatus = 'LATE';
    decision = 'DEADLINE_CANNOT_BE_MET';
    const matNote =
      materialConstraints.length > 0 ? ` Material constraint: ${materialConstraints[0]}` : '';
    const bottleNote = bottleneckMachineCode
      ? ` Primary queue delay occurs at ${bottleneckMachineCode}.`
      : '';
    explanation = `Projected completion misses the requested due date by ${hoursLate.toFixed(1)} hours (${totalRouteOpsCount} operations, ${(totalProductionMinutes / 60).toFixed(1)}h machining + ${(totalWaitingMinutes / 60).toFixed(1)}h queue wait).${matNote}${bottleNote}`;
  } else if (slackHours <= riskBufferHours) {
    feasibilityStatus = 'AT_RISK';
    decision = 'CAN_ACCEPT_WITH_RISK';
    explanation = `Projected completion finishes ${slackHours.toFixed(1)} hours before the deadline, which is inside the ${riskBufferHours}-hour safety risk buffer.${bottleneckMachineCode ? ` Monitor ${bottleneckMachineCode} closely.` : ''}`;
  } else {
    feasibilityStatus = 'ON_TIME';
    decision = 'CAN_ACCEPT';
    explanation = `All ${totalRouteOpsCount} operations fit within available finite machine capacity with ${slackHours.toFixed(1)} hours of buffer before the requested delivery date.`;
  }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    productId: order.productId,
    productName,
    quantity: order.quantity,
    priority,
    requestedDueAt: order.requestedDueAt,
    earliestStartAt: new Date(startMs).toISOString(),
    plannedCompletionAt: new Date(endMs).toISOString(),
    slackHours,
    hoursLate,
    allocatedOperations: scheduledOps.length,
    totalOperations: totalRouteOpsCount,
    unscheduledOperations: 0,
    totalProductionMinutes,
    totalWaitingMinutes,
    materialConstraints,
    machineConstraints,
    bottleneckMachineCode,
    feasibilityStatus,
    decision,
    explanation,
  };
}

/**
 * Generates a full deterministic finite-capacity production schedule.
 * Heuristic: Priority-based list scheduling (Priority 1..5 -> Requested Due Date -> Order Date -> ID).
 */
export function generateProductionSchedule(input: ScheduleInput): ScheduleRunResult {
  const validation = validateScheduleInput(input);
  const horizonStartMs = input.anchorTimeMs;
  const horizonDays = Math.max(1, input.factory.planningHorizonDays || 60);
  const horizonEndMs = horizonStartMs + horizonDays * MS_PER_DAY;
  const timezone = input.factory.timezone || 'Asia/Kolkata';

  const productMap = new Map(input.products.map((p) => [p.id, p]));
  const materialMap = new Map(input.materials.map((m) => [m.id, m]));
  const machineMap = new Map(input.machines.map((m) => [m.id, m]));

  // Active route per product (highest version active route)
  const activeRouteByProduct = new Map<string, ProductionRoute>();
  for (const r of input.routes) {
    if (!r.isActive) continue;
    const existing = activeRouteByProduct.get(r.productId);
    if (!existing || r.version > existing.version) {
      activeRouteByProduct.set(r.productId, r);
    }
  }

  // Operations grouped by routeId, sorted by sequenceNumber
  const routeOpsByRoute = new Map<string, RouteOperation[]>();
  for (const op of input.routeOperations) {
    if (!op.isActive) continue;
    const list = routeOpsByRoute.get(op.routeId) ?? [];
    list.push(op);
    routeOpsByRoute.set(op.routeId, list);
  }
  for (const list of routeOpsByRoute.values()) {
    list.sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  }

  // Compatible machines per routeOperationId
  const romByOp = new Map<string, RouteOperationMachine[]>();
  for (const rom of input.routeOperationMachines) {
    const list = romByOp.get(rom.routeOperationId) ?? [];
    list.push(rom);
    romByOp.set(rom.routeOperationId, list);
  }

  // Build machine calendars across the horizon
  const machineBaseContinuous = new Map<string, TimeInterval[]>();
  const machineFreeWindows = new Map<string, TimeInterval[]>();
  const machineOvertimeIntervals = new Map<string, TimeInterval[]>();
  const machineDowntimeIntervals = new Map<string, TimeInterval[]>();

  for (const machine of input.machines) {
    const expanded = expandShiftCalendars(
      machine,
      input.shifts,
      input.machineShiftAssignments,
      horizonStartMs,
      horizonDays,
      timezone,
      input.overtimeWindows ?? [],
    );

    const machineMaint = input.maintenanceWindows
      .filter((mw) => mw.machineId === machine.id)
      .map((mw) => ({
        startMs: Date.parse(mw.startAt),
        endMs: Date.parse(mw.endAt),
      }))
      .filter((iv) => Number.isFinite(iv.startMs) && Number.isFinite(iv.endMs) && iv.endMs > iv.startMs);

    // If machine is currently marked DOWN without an explicit window, don't erase windows unless downtime event exists,
    // wait: if status === 'DOWN' and no explicit downtime window covers now, treat the entire horizon as unavailable
    const mergedDowntime = mergeIntervals(machineMaint, false);
    const availableAfterDowntime =
      machine.status === 'DOWN' && mergedDowntime.length === 0
        ? []
        : subtractUnavailableIntervals(expanded.continuousWindows, mergedDowntime);

    machineBaseContinuous.set(machine.id, availableAfterDowntime);
    machineFreeWindows.set(
      machine.id,
      availableAfterDowntime.map((iv) => ({ ...iv })),
    );
    machineOvertimeIntervals.set(machine.id, expanded.overtimeIntervals);
    machineDowntimeIntervals.set(machine.id, mergedDowntime);
  }

  // Fixed reservations: COMPLETED, IN_PROGRESS, and explicitly frozen operations cannot be moved
  const fixedOps = (input.fixedOperations ?? []).filter(
    (op) =>
      (op.status === 'COMPLETED' || op.status === 'IN_PROGRESS' || op.isFrozen) &&
      op.machineId &&
      op.startAt &&
      op.endAt,
  );
  const fixedOpByKey = new Map<string, ScheduledOperation>();

  for (const fop of fixedOps) {
    fixedOpByKey.set(`${fop.orderId}:${fop.routeOperationId}`, fop);
    if (fop.machineId && fop.startAt && fop.endAt) {
      const startMs = Date.parse(fop.startAt);
      const endMs = Date.parse(fop.endAt);
      const currentFree = machineFreeWindows.get(fop.machineId) ?? [];
      machineFreeWindows.set(
        fop.machineId,
        subtractUnavailableIntervals(currentFree, [{ startMs, endMs }]),
      );
    }
  }

  // Filter eligible orders
  const explicitInclude = new Set(input.includeOrderIds ?? []);
  const eligibleOrders = input.orders.filter((o) => {
    if (o.status === 'CANCELLED') return false;
    if (o.status === 'DRAFT' && !explicitInclude.has(o.id)) return false;
    if (o.quantity <= 0) return false;
    return true;
  });

  // Sort orders deterministically: priority (1 highest -> 5 lowest), requestedDueAt asc, orderDate asc, id asc
  const sortedOrders = [...eligibleOrders].sort((a, b) => {
    const prioA = input.priorityOverrides?.[a.id] ?? a.priority;
    const prioB = input.priorityOverrides?.[b.id] ?? b.priority;
    if (prioA !== prioB) return prioA - prioB;
    const dueDiff = Date.parse(a.requestedDueAt) - Date.parse(b.requestedDueAt);
    if (dueDiff !== 0) return dueDiff;
    const dateDiff = Date.parse(a.orderDate) - Date.parse(b.orderDate);
    if (dateDiff !== 0) return dateDiff;
    return a.id.localeCompare(b.id);
  });

  const allScheduledOperations: ScheduledOperation[] = [];
  const orderFeasibilities: OrderFeasibility[] = [];

  for (const order of sortedOrders) {
    const product = productMap.get(order.productId);
    const productName = product?.name ?? 'Unknown Product';
    const effectivePriority = input.priorityOverrides?.[order.id] ?? order.priority;
    const route = activeRouteByProduct.get(order.productId);
    const routeOps = route ? routeOpsByRoute.get(route.id) ?? [] : [];

    // Evaluate material constraints for this order
    const reqs = input.orderMaterialRequirements.filter((r) => r.orderId === order.id);
    let materialReadyMs = horizonStartMs;
    const materialConstraints: string[] = [];
    let unresolvableMaterialBlock = false;

    for (const req of reqs) {
      if (req.availableQuantity < req.requiredQuantity) {
        const mat = materialMap.get(req.materialId);
        const matName = mat ? `${mat.materialCode} (${mat.materialName})` : req.materialId;
        const shortage = req.requiredQuantity - req.availableQuantity;
        if (!req.expectedArrivalAt || Number.isNaN(Date.parse(req.expectedArrivalAt))) {
          unresolvableMaterialBlock = true;
          materialConstraints.push(
            `Short ${shortage} units of ${matName} with no expected arrival date configured.`,
          );
        } else {
          const arrivalMs = Date.parse(req.expectedArrivalAt);
          if (arrivalMs > materialReadyMs) {
            materialReadyMs = arrivalMs;
          }
          if (arrivalMs > horizonStartMs) {
            materialConstraints.push(
              `Awaiting ${shortage} units of ${matName} (expected ${new Date(arrivalMs).toISOString()}).`,
            );
          }
        }
      }
    }

    if (!route || routeOps.length === 0) {
      orderFeasibilities.push(
        calculateDeliveryFeasibility(
          order,
          productName,
          effectivePriority,
          [],
          0,
          input.factory.riskBufferHours,
          materialConstraints,
          true,
          false,
        ),
      );
      continue;
    }

    const orderOpsResult: ScheduledOperation[] = [];
    let predecessorEndMs = Math.max(horizonStartMs, materialReadyMs);
    let predecessorFailed = false;
    let missingMachinesOrShifts = false;

    for (const ro of routeOps) {
      const fixedKey = `${order.id}:${ro.id}`;
      const fixed = fixedOpByKey.get(fixedKey);
      const { setupDurationMinutes, runDurationMinutes, totalDurationMinutes } =
        calculateOperationDuration(ro.setupTimeMinutes, ro.runTimeMinutesPerUnit, order.quantity);

      // 1. Preserve COMPLETED / IN_PROGRESS / FROZEN operations untouched
      if (fixed && fixed.machineId && fixed.startAt && fixed.endAt) {
        const machine = machineMap.get(fixed.machineId);
        const preserved: ScheduledOperation = {
          ...fixed,
          scheduleRunId: input.runId,
          machineCode: machine?.machineCode ?? fixed.machineCode,
          orderNumber: order.orderNumber,
          productName,
        };
        orderOpsResult.push(preserved);
        allScheduledOperations.push(preserved);
        predecessorEndMs = Math.max(predecessorEndMs, Date.parse(fixed.endAt));
        continue;
      }

      // 2. If material is missing without an ETA, block the entire chain
      if (unresolvableMaterialBlock) {
        const blocked: ScheduledOperation = {
          id: `${input.runId}_${order.id}_${ro.id}`,
          orderId: order.id,
          orderNumber: order.orderNumber,
          productId: order.productId,
          productName,
          routeOperationId: ro.id,
          operationCode: ro.operationCode,
          operationName: ro.operationName,
          sequenceNumber: ro.sequenceNumber,
          machineId: null,
          machineCode: null,
          startAt: null,
          endAt: null,
          setupDurationMinutes,
          runDurationMinutes,
          totalDurationMinutes,
          overtimeMinutes: 0,
          waitingMinutes: 0,
          status: 'BLOCKED',
          isFrozen: false,
          scheduleRunId: input.runId,
          blockingReason: materialConstraints[0] ?? 'Blocked by missing material arrival date.',
          usedAlternateMachine: false,
        };
        orderOpsResult.push(blocked);
        allScheduledOperations.push(blocked);
        predecessorFailed = true;
        continue;
      }

      // 3. If predecessor operation could not be scheduled, downstream cannot start
      if (predecessorFailed) {
        const unsched: ScheduledOperation = {
          id: `${input.runId}_${order.id}_${ro.id}`,
          orderId: order.id,
          orderNumber: order.orderNumber,
          productId: order.productId,
          productName,
          routeOperationId: ro.id,
          operationCode: ro.operationCode,
          operationName: ro.operationName,
          sequenceNumber: ro.sequenceNumber,
          machineId: null,
          machineCode: null,
          startAt: null,
          endAt: null,
          setupDurationMinutes,
          runDurationMinutes,
          totalDurationMinutes,
          overtimeMinutes: 0,
          waitingMinutes: 0,
          status: 'UNSCHEDULED',
          isFrozen: false,
          scheduleRunId: input.runId,
          blockingReason: `Predecessor operation in route sequence could not be scheduled.`,
          usedAlternateMachine: false,
        };
        orderOpsResult.push(unsched);
        allScheduledOperations.push(unsched);
        continue;
      }

      // 4. Resolve compatible machines (must be mapped AND possess required capability AND active)
      const mappedMachines = (romByOp.get(ro.id) ?? [])
        .map((rom) => {
          const machine = machineMap.get(rom.machineId);
          return machine ? { machine, preferenceRank: rom.preferenceRank } : null;
        })
        .filter((entry): entry is { machine: Machine; preferenceRank: number } => {
          if (!entry) return false;
          const { machine } = entry;
          return (
            machine.isActive &&
            machine.status !== 'INACTIVE' &&
            machine.capabilities.includes(ro.requiredCapability)
          );
        })
        .sort(
          (a, b) =>
            a.preferenceRank - b.preferenceRank ||
            a.machine.machineCode.localeCompare(b.machine.machineCode),
        );

      const eligibleMachines = ro.allowAlternateMachine
        ? mappedMachines
        : mappedMachines.slice(0, 1);

      if (eligibleMachines.length === 0) {
        missingMachinesOrShifts = true;
        const unsched: ScheduledOperation = {
          id: `${input.runId}_${order.id}_${ro.id}`,
          orderId: order.id,
          orderNumber: order.orderNumber,
          productId: order.productId,
          productName,
          routeOperationId: ro.id,
          operationCode: ro.operationCode,
          operationName: ro.operationName,
          sequenceNumber: ro.sequenceNumber,
          machineId: null,
          machineCode: null,
          startAt: null,
          endAt: null,
          setupDurationMinutes,
          runDurationMinutes,
          totalDurationMinutes,
          overtimeMinutes: 0,
          waitingMinutes: 0,
          status: 'UNSCHEDULED',
          isFrozen: false,
          scheduleRunId: input.runId,
          blockingReason: `No active compatible machine with capability "${ro.requiredCapability}" is mapped to operation "${ro.operationName}".`,
          usedAlternateMachine: false,
        };
        orderOpsResult.push(unsched);
        allScheduledOperations.push(unsched);
        predecessorFailed = true;
        continue;
      }

      const forcedMachineId = input.lockedMachineAssignments?.[fixedKey];
      const bestChoice = selectBestCompatibleMachine(
        eligibleMachines,
        machineFreeWindows,
        machineOvertimeIntervals,
        predecessorEndMs,
        totalDurationMinutes,
        forcedMachineId,
      );

      if (!bestChoice) {
        // Distinguish whether operation exceeds any continuous shift length vs horizon exhaustion
        let longestShiftWindowMin = 0;
        let hasAnyWorkingWindow = false;
        for (const em of eligibleMachines) {
          const base = machineBaseContinuous.get(em.machine.id) ?? [];
          for (const w of base) {
            hasAnyWorkingWindow = true;
            longestShiftWindowMin = Math.max(
              longestShiftWindowMin,
              Math.round((w.endMs - w.startMs) / MS_PER_MINUTE),
            );
          }
        }

        if (!hasAnyWorkingWindow) {
          missingMachinesOrShifts = true;
        }

        const reason = !hasAnyWorkingWindow
          ? `Compatible machines (${eligibleMachines.map((e) => e.machine.machineCode).join(', ')}) have no active shift capacity in the horizon.`
          : totalDurationMinutes > longestShiftWindowMin
            ? `Operation duration (${totalDurationMinutes}m) exceeds the longest continuous available working shift interval (${longestShiftWindowMin}m). Split operations are not enabled in this release.`
            : `No continuous ${totalDurationMinutes}m slot available on compatible machines (${eligibleMachines.map((e) => e.machine.machineCode).join(', ')}) within the ${horizonDays}-day planning horizon.`;

        const unsched: ScheduledOperation = {
          id: `${input.runId}_${order.id}_${ro.id}`,
          orderId: order.id,
          orderNumber: order.orderNumber,
          productId: order.productId,
          productName,
          routeOperationId: ro.id,
          operationCode: ro.operationCode,
          operationName: ro.operationName,
          sequenceNumber: ro.sequenceNumber,
          machineId: null,
          machineCode: null,
          startAt: null,
          endAt: null,
          setupDurationMinutes,
          runDurationMinutes,
          totalDurationMinutes,
          overtimeMinutes: 0,
          waitingMinutes: 0,
          status: 'UNSCHEDULED',
          isFrozen: false,
          scheduleRunId: input.runId,
          blockingReason: reason,
          usedAlternateMachine: false,
        };
        orderOpsResult.push(unsched);
        allScheduledOperations.push(unsched);
        predecessorFailed = true;
        continue;
      }

      // Reserve the machine interval immediately
      const currentFree = machineFreeWindows.get(bestChoice.machine.id) ?? [];
      machineFreeWindows.set(
        bestChoice.machine.id,
        subtractUnavailableIntervals(currentFree, [
          { startMs: bestChoice.startMs, endMs: bestChoice.endMs },
        ]),
      );

      const waitingMinutes = Math.max(
        0,
        Math.round((bestChoice.startMs - predecessorEndMs) / MS_PER_MINUTE),
      );
      const primaryMachineId = eligibleMachines[0]?.machine.id;

      const scheduledOp: ScheduledOperation = {
        id: `${input.runId}_${order.id}_${ro.id}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        productId: order.productId,
        productName,
        routeOperationId: ro.id,
        operationCode: ro.operationCode,
        operationName: ro.operationName,
        sequenceNumber: ro.sequenceNumber,
        machineId: bestChoice.machine.id,
        machineCode: bestChoice.machine.machineCode,
        startAt: new Date(bestChoice.startMs).toISOString(),
        endAt: new Date(bestChoice.endMs).toISOString(),
        setupDurationMinutes,
        runDurationMinutes,
        totalDurationMinutes,
        overtimeMinutes: bestChoice.overtimeMinutes,
        waitingMinutes,
        status: 'PLANNED',
        isFrozen: false,
        scheduleRunId: input.runId,
        blockingReason: null,
        usedAlternateMachine: bestChoice.machine.id !== primaryMachineId,
      };

      orderOpsResult.push(scheduledOp);
      allScheduledOperations.push(scheduledOp);
      predecessorEndMs = bestChoice.endMs;
    }

    orderFeasibilities.push(
      calculateDeliveryFeasibility(
        order,
        productName,
        effectivePriority,
        orderOpsResult,
        routeOps.length,
        input.factory.riskBufferHours,
        materialConstraints,
        false,
        missingMachinesOrShifts,
      ),
    );
  }

  // Calculate metrics over a clear, explicit time window
  const metricsWindowDays = input.metricsWindowDays ?? 7;
  const metricsWindowEndMs = Math.min(horizonEndMs, horizonStartMs + metricsWindowDays * MS_PER_DAY);

  const metrics = calculateScheduleMetrics(
    allScheduledOperations,
    orderFeasibilities,
    input.machines,
    machineBaseContinuous,
    machineDowntimeIntervals,
    machineOvertimeIntervals,
    horizonStartMs,
    metricsWindowEndMs,
  );

  const insights = generateActionableInsights(
    metrics,
    orderFeasibilities,
    allScheduledOperations,
    horizonStartMs,
  );

  const invariantCheck = verifyScheduleInvariants(
    allScheduledOperations,
    orderFeasibilities,
    input.machines,
    input.routeOperations,
    machineDowntimeIntervals,
    fixedOps,
  );

  return {
    id: input.runId,
    factoryId: input.factory.id,
    scenarioId: input.scenarioId ?? null,
    runType: input.runType,
    generatedAt: new Date().toISOString(),
    anchorTimeAt: new Date(horizonStartMs).toISOString(),
    algorithmNote:
      'Deterministic priority-based finite-capacity list scheduling heuristic (non-preemptive operations; does not claim mathematical global optimality).',
    operations: allScheduledOperations,
    orderFeasibilities,
    metrics,
    insights,
    validationWarnings: [...validation.errors, ...validation.warnings],
    invariantsValid: invariantCheck.valid,
    invariantViolations: invariantCheck.violations,
  };
}

/**
 * Computes transparent schedule and machine utilization metrics.
 * Machine utilization = (Occupied scheduled production time [setup + run] / Available working time) * 100
 * within the explicitly declared [windowStartMs, windowEndMs] window.
 */
export function calculateScheduleMetrics(
  operations: ScheduledOperation[],
  orderFeasibilities: OrderFeasibility[],
  machines: Machine[],
  machineAvailableIntervals: Map<string, TimeInterval[]>,
  machineDowntimeIntervals: Map<string, TimeInterval[]>,
  machineOvertimeIntervals: Map<string, TimeInterval[]>,
  windowStartMs: number,
  windowEndMs: number,
): ScheduleMetrics {
  const scheduledOps = operations.filter(
    (op) => op.status !== 'UNSCHEDULED' && op.status !== 'BLOCKED' && op.startAt && op.endAt,
  );
  const unscheduledOps = operations.filter(
    (op) => op.status === 'UNSCHEDULED' || op.status === 'BLOCKED',
  );
  const completedOps = operations.filter((op) => op.status === 'COMPLETED');

  let hasCompleteCostData = true;
  let totalOperatingCost = 0;
  let totalOvertimeCost = 0;

  const machineMetrics: MachineUtilizationMetric[] = machines
    .filter((m) => m.isActive && m.status !== 'INACTIVE')
    .map((machine) => {
      const mOps = scheduledOps.filter((op) => op.machineId === machine.id);
      const availIntervals = machineAvailableIntervals.get(machine.id) ?? [];
      const downIntervals = machineDowntimeIntervals.get(machine.id) ?? [];
      const otIntervals = machineOvertimeIntervals.get(machine.id) ?? [];

      const availableMinutes = sumIntervalMinutes(availIntervals, windowStartMs, windowEndMs);
      const downtimeMinutes = sumIntervalMinutes(downIntervals, windowStartMs, windowEndMs);

      // Occupied minutes clipped to metrics window for fair utilization percentage
      const occupiedWindowMinutes = sumIntervalMinutes(
        mOps.map((op) => ({
          startMs: Date.parse(op.startAt!),
          endMs: Date.parse(op.endAt!),
        })),
        windowStartMs,
        windowEndMs,
      );

      // Full-schedule occupied & overtime minutes for cost calculations
      const totalOccupiedMinutes = mOps.reduce((sum, op) => sum + op.totalDurationMinutes, 0);
      const totalOtMinutes = mOps.reduce((sum, op) => {
        if (op.overtimeMinutes > 0) return sum + op.overtimeMinutes;
        return (
          sum +
          calculateOvertimeOverlapMinutes(
            Date.parse(op.startAt!),
            Date.parse(op.endAt!),
            otIntervals,
          )
        );
      }, 0);
      const regularMinutes = Math.max(0, totalOccupiedMinutes - totalOtMinutes);

      let estOpCost: number | null = null;
      let estOtCost: number | null = null;

      if (machine.hourlyOperatingCost !== null && Number.isFinite(machine.hourlyOperatingCost)) {
        estOpCost = Number(((regularMinutes / 60) * machine.hourlyOperatingCost).toFixed(2));
        totalOperatingCost += estOpCost;
      } else {
        hasCompleteCostData = false;
      }

      if (totalOtMinutes > 0) {
        if (machine.overtimeCostPerHour !== null && Number.isFinite(machine.overtimeCostPerHour)) {
          estOtCost = Number(((totalOtMinutes / 60) * machine.overtimeCostPerHour).toFixed(2));
          totalOvertimeCost += estOtCost;
        } else {
          hasCompleteCostData = false;
        }
      } else {
        estOtCost = 0;
      }

      const utilizationPercent =
        availableMinutes > 0
          ? Number(Math.min(100, (occupiedWindowMinutes / availableMinutes) * 100).toFixed(1))
          : 0;

      return {
        machineId: machine.id,
        machineCode: machine.machineCode,
        machineName: machine.machineName,
        status: machine.status,
        occupiedMinutes: occupiedWindowMinutes,
        availableMinutes,
        downtimeMinutes,
        overtimeMinutes: totalOtMinutes,
        utilizationPercent,
        scheduledOperationCount: mOps.length,
        isBottleneck: false,
        estimatedOperatingCost: estOpCost,
        estimatedOvertimeCost: estOtCost,
      };
    });

  // Mark bottleneck machines (highest utilization >= 60%, or top utilized machine if any work scheduled)
  const sortedByUtil = [...machineMetrics].sort(
    (a, b) =>
      b.utilizationPercent - a.utilizationPercent ||
      b.scheduledOperationCount - a.scheduledOperationCount,
  );
  if (sortedByUtil.length > 0 && sortedByUtil[0].occupiedMinutes > 0) {
    const peakUtil = sortedByUtil[0].utilizationPercent;
    for (const m of machineMetrics) {
      if (m.utilizationPercent >= Math.max(55, peakUtil - 10) && m.occupiedMinutes > 0) {
        m.isBottleneck = true;
      }
    }
  }

  const totalAvailableMachineMin = machineMetrics.reduce((s, m) => s + m.availableMinutes, 0);
  const totalOccupiedWindowMin = machineMetrics.reduce((s, m) => s + m.occupiedMinutes, 0);
  const totalPlannedMin = scheduledOps.reduce((s, op) => s + op.totalDurationMinutes, 0);
  const totalWaitingMin = scheduledOps.reduce((s, op) => s + op.waitingMinutes, 0);
  const totalOvertimeMin = scheduledOps.reduce((s, op) => s + op.overtimeMinutes, 0);

  let makespanHours = 0;
  if (scheduledOps.length > 0) {
    const minStart = Math.min(...scheduledOps.map((o) => Date.parse(o.startAt!)));
    const maxEnd = Math.max(...scheduledOps.map((o) => Date.parse(o.endAt!)));
    makespanHours = Number(Math.max(0, (maxEnd - minStart) / MS_PER_HOUR).toFixed(1));
  }

  const onTimeOrders = orderFeasibilities.filter((f) => f.feasibilityStatus === 'ON_TIME').length;
  const atRiskOrders = orderFeasibilities.filter((f) => f.feasibilityStatus === 'AT_RISK').length;
  const lateOrders = orderFeasibilities.filter((f) => f.feasibilityStatus === 'LATE').length;
  const noCapacityOrders = orderFeasibilities.filter(
    (f) => f.feasibilityStatus === 'NO_CAPACITY',
  ).length;

  const totalWeightedTardiness = Number(
    orderFeasibilities
      .reduce((sum, f) => sum + PRIORITY_WEIGHTS[f.priority] * f.hoursLate, 0)
      .toFixed(2),
  );

  return {
    windowStartAt: new Date(windowStartMs).toISOString(),
    windowEndAt: new Date(windowEndMs).toISOString(),
    includesSetupTime: true,
    totalOrders: orderFeasibilities.length,
    scheduledOrders: orderFeasibilities.filter((f) => f.feasibilityStatus !== 'NO_CAPACITY').length,
    unscheduledOrders: noCapacityOrders,
    onTimeOrders,
    atRiskOrders,
    lateOrders,
    noCapacityOrders,
    completedOperations: completedOps.length,
    plannedOperations: scheduledOps.length - completedOps.length,
    unscheduledOperations: unscheduledOps.length,
    totalPlannedProductionHours: Number((totalPlannedMin / 60).toFixed(1)),
    totalAvailableMachineHours: Number((totalAvailableMachineMin / 60).toFixed(1)),
    totalWaitingHours: Number((totalWaitingMin / 60).toFixed(1)),
    totalOvertimeHours: Number((totalOvertimeMin / 60).toFixed(2)),
    overallMachineUtilizationPercent:
      totalAvailableMachineMin > 0
        ? Number(Math.min(100, (totalOccupiedWindowMin / totalAvailableMachineMin) * 100).toFixed(1))
        : 0,
    makespanHours,
    totalWeightedTardiness,
    estimatedOperatingCost: hasCompleteCostData ? Number(totalOperatingCost.toFixed(2)) : null,
    estimatedOvertimeCost: hasCompleteCostData ? Number(totalOvertimeCost.toFixed(2)) : null,
    hasCompleteCostData,
    bottleneckMachines: machineMetrics.filter((m) => m.isBottleneck),
    machineMetrics,
  };
}

/**
 * Generates grounded, calculation-driven operational insights — zero hardcoded statements.
 */
function generateActionableInsights(
  metrics: ScheduleMetrics,
  feasibilities: OrderFeasibility[],
  operations: ScheduledOperation[],
  anchorTimeMs: number,
): ActionableInsight[] {
  const insights: ActionableInsight[] = [];
  const next48hMs = anchorTimeMs + 48 * MS_PER_HOUR;

  // 1. Bottleneck resource insight
  const topBottleneck = [...metrics.machineMetrics].sort(
    (a, b) => b.utilizationPercent - a.utilizationPercent,
  )[0];

  if (topBottleneck && topBottleneck.occupiedMinutes > 0) {
    const upcomingOrderSet = new Set(
      operations
        .filter(
          (op) =>
            op.machineId === topBottleneck.machineId &&
            op.startAt &&
            Date.parse(op.startAt) <= next48hMs &&
            op.status !== 'COMPLETED',
        )
        .map((op) => op.orderId),
    );
    insights.push({
      id: `insight-bottleneck-${topBottleneck.machineCode}`,
      severity: topBottleneck.utilizationPercent >= 75 ? 'CRITICAL' : 'WARNING',
      category: 'BOTTLENECK',
      relatedMachineCode: topBottleneck.machineCode,
      message: `${topBottleneck.machineCode} (${topBottleneck.machineName}) is the primary bottleneck at ${topBottleneck.utilizationPercent}% utilization over the 7-day window. ${upcomingOrderSet.size} order${upcomingOrderSet.size === 1 ? '' : 's'} require this resource within the next 48 hours.`,
    });
  }

  // 2. Late / unschedulable orders
  const lateList = feasibilities.filter((f) => f.feasibilityStatus === 'LATE');
  for (const late of lateList.slice(0, 2)) {
    insights.push({
      id: `insight-late-${late.orderId}`,
      severity: 'CRITICAL',
      category: 'DELIVERY_RISK',
      relatedOrderNumber: late.orderNumber,
      message: `Order ${late.orderNumber} (${late.customerName}) is projected ${late.hoursLate.toFixed(1)}h past its requested due date. Consider testing overtime or reprioritization in DisruptionOS.`,
    });
  }

  // 3. At-risk orders within buffer
  const atRiskList = feasibilities.filter((f) => f.feasibilityStatus === 'AT_RISK');
  if (atRiskList.length > 0) {
    insights.push({
      id: `insight-at-risk-summary`,
      severity: 'WARNING',
      category: 'DELIVERY_RISK',
      relatedOrderNumber: atRiskList[0].orderNumber,
      message: `${atRiskList.length} order${atRiskList.length === 1 ? '' : 's'} (${atRiskList.map((o) => o.orderNumber).join(', ')}) finish within the configured safety risk buffer and are sensitive to minor machine downtime.`,
    });
  }

  // 4. Material-constrained orders
  const matConstrained = feasibilities.filter((f) => f.materialConstraints.length > 0);
  if (matConstrained.length > 0) {
    insights.push({
      id: `insight-material-constraint`,
      severity: 'WARNING',
      category: 'MATERIAL',
      relatedOrderNumber: matConstrained[0].orderNumber,
      message: `${matConstrained.length} order${matConstrained.length === 1 ? '' : 's'} (${matConstrained.map((o) => o.orderNumber).join(', ')}) have active material arrival constraints delaying production release.`,
    });
  }

  return insights;
}

/**
 * Verifies mandatory scheduling invariants after every schedule run.
 */
export function verifyScheduleInvariants(
  operations: ScheduledOperation[],
  feasibilities: OrderFeasibility[],
  machines: Machine[],
  routeOperations: RouteOperation[],
  machineDowntimeIntervals: Map<string, TimeInterval[]>,
  fixedOperations: ScheduledOperation[],
): { valid: boolean; violations: string[] } {
  const violations: string[] = [];
  const machineMap = new Map(machines.map((m) => [m.id, m]));
  const routeOpMap = new Map(routeOperations.map((ro) => [ro.id, ro]));

  // 1. No machine overlap & downtime respect & capability match
  const opsByMachine = new Map<string, ScheduledOperation[]>();
  for (const op of operations) {
    if (op.status === 'UNSCHEDULED' || op.status === 'BLOCKED') {
      if (!op.blockingReason) {
        violations.push(`Unscheduled operation ${op.operationCode} (${op.orderNumber}) has no explanation.`);
      }
      continue;
    }
    if (!op.machineId || !op.startAt || !op.endAt) {
      violations.push(`Scheduled operation ${op.operationCode} (${op.orderNumber}) missing machine or timestamps.`);
      continue;
    }

    const machine = machineMap.get(op.machineId);
    const ro = routeOpMap.get(op.routeOperationId);
    if (machine && ro && !machine.capabilities.includes(ro.requiredCapability)) {
      violations.push(
        `Incompatible machine ${machine.machineCode} assigned to ${op.operationCode} (requires ${ro.requiredCapability}).`,
      );
    }

    // Check downtime overlap (only for non-frozen planned operations)
    if (!op.isFrozen && op.status === 'PLANNED') {
      const startMs = Date.parse(op.startAt);
      const endMs = Date.parse(op.endAt);
      const downtimes = machineDowntimeIntervals.get(op.machineId) ?? [];
      for (const dt of downtimes) {
        if (startMs < dt.endMs && endMs > dt.startMs) {
          violations.push(
            `Operation ${op.operationCode} (${op.orderNumber}) on ${op.machineCode} overlaps machine downtime.`,
          );
        }
      }
    }

    const list = opsByMachine.get(op.machineId) ?? [];
    list.push(op);
    opsByMachine.set(op.machineId, list);
  }

  for (const [machineId, list] of opsByMachine.entries()) {
    const sorted = [...list].sort((a, b) => Date.parse(a.startAt!) - Date.parse(b.startAt!));
    for (let i = 1; i < sorted.length; i++) {
      const prevEnd = Date.parse(sorted[i - 1].endAt!);
      const currStart = Date.parse(sorted[i].startAt!);
      if (currStart < prevEnd) {
        violations.push(
          `Machine overlap on ${machineId}: ${sorted[i - 1].orderNumber}/${sorted[i - 1].operationCode} overlaps ${sorted[i].orderNumber}/${sorted[i].operationCode}.`,
        );
      }
    }
  }

  // 2. Operation precedence per order
  const opsByOrder = new Map<string, ScheduledOperation[]>();
  for (const op of operations) {
    const list = opsByOrder.get(op.orderId) ?? [];
    list.push(op);
    opsByOrder.set(op.orderId, list);
  }
  for (const [orderId, list] of opsByOrder.entries()) {
    const sorted = [...list].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (prev.endAt && curr.startAt && Date.parse(curr.startAt) < Date.parse(prev.endAt)) {
        violations.push(
          `Precedence violated for order ${orderId}: seq ${curr.sequenceNumber} starts before seq ${prev.sequenceNumber} ends.`,
        );
      }
    }
  }

  // 3. Completed operations preserved
  for (const fop of fixedOperations.filter((f) => f.status === 'COMPLETED')) {
    const matched = operations.find(
      (op) => op.orderId === fop.orderId && op.routeOperationId === fop.routeOperationId,
    );
    if (matched && (matched.machineId !== fop.machineId || matched.startAt !== fop.startAt || matched.endAt !== fop.endAt)) {
      violations.push(
        `Completed operation ${fop.operationCode} (${fop.orderNumber}) was moved during scheduling.`,
      );
    }
  }

  // 4. Partially scheduled orders must not be ON_TIME
  for (const f of feasibilities) {
    if (f.unscheduledOperations > 0 && f.feasibilityStatus === 'ON_TIME') {
      violations.push(`Partially scheduled order ${f.orderNumber} was erroneously marked ON_TIME.`);
    }
  }

  return { valid: violations.length === 0, violations };
}

/**
 * Runs a non-mutating PromiseDate what-if evaluation for a proposed or existing order
 * against current finite factory capacity and existing commitments.
 */
export function evaluatePromiseDate(
  workspace: FactoryWorkspaceState,
  proposedOrder: CustomerOrder,
  proposedMaterialReqs: OrderMaterialRequirement[],
  anchorTimeMs: number,
  baselineRun?: ScheduleRunResult,
): {
  feasibility: OrderFeasibility;
  operations: ScheduledOperation[];
  whatIfSchedule: ScheduleRunResult;
  impactedExistingOrders: Array<{
    orderNumber: string;
    customerName: string;
    baselineCompletionAt: string | null;
    newCompletionAt: string | null;
    delayAddedHours: number;
  }>;
} {
  const existingWithoutProposed = workspace.orders.filter((o) => o.id !== proposedOrder.id);
  const combinedOrders = [...existingWithoutProposed, { ...proposedOrder, status: 'CONFIRMED' as const }];
  const combinedMatReqs = [
    ...workspace.orderMaterialRequirements.filter((r) => r.orderId !== proposedOrder.id),
    ...proposedMaterialReqs,
  ];

  const baseline =
    baselineRun ??
    generateProductionSchedule({
      runId: `baseline-ref-${anchorTimeMs}`,
      runType: 'BASELINE',
      anchorTimeMs,
      factory: workspace.factory,
      shifts: workspace.shifts,
      machines: workspace.machines,
      machineShiftAssignments: workspace.machineShiftAssignments,
      maintenanceWindows: workspace.maintenanceWindows,
      products: workspace.products,
      routes: workspace.routes,
      routeOperations: workspace.routeOperations,
      routeOperationMachines: workspace.routeOperationMachines,
      materials: workspace.materials,
      orders: existingWithoutProposed,
      orderMaterialRequirements: workspace.orderMaterialRequirements,
      fixedOperations: workspace.fixedOperations,
    });

  const whatIfSchedule = generateProductionSchedule({
    runId: `whatif-${proposedOrder.id}-${anchorTimeMs}`,
    runType: 'WHAT_IF',
    anchorTimeMs,
    factory: workspace.factory,
    shifts: workspace.shifts,
    machines: workspace.machines,
    machineShiftAssignments: workspace.machineShiftAssignments,
    maintenanceWindows: workspace.maintenanceWindows,
    products: workspace.products,
    routes: workspace.routes,
    routeOperations: workspace.routeOperations,
    routeOperationMachines: workspace.routeOperationMachines,
    materials: workspace.materials,
    orders: combinedOrders,
    orderMaterialRequirements: combinedMatReqs,
    fixedOperations: workspace.fixedOperations,
    includeOrderIds: [proposedOrder.id],
  });

  const feasibility = whatIfSchedule.orderFeasibilities.find((f) => f.orderId === proposedOrder.id)!;
  const operations = whatIfSchedule.operations.filter((op) => op.orderId === proposedOrder.id);

  // Measure impact on existing orders
  const baseFeasMap = new Map(baseline.orderFeasibilities.map((f) => [f.orderId, f]));
  const impactedExistingOrders: Array<{
    orderNumber: string;
    customerName: string;
    baselineCompletionAt: string | null;
    newCompletionAt: string | null;
    delayAddedHours: number;
  }> = [];

  for (const newF of whatIfSchedule.orderFeasibilities) {
    if (newF.orderId === proposedOrder.id) continue;
    const oldF = baseFeasMap.get(newF.orderId);
    if (!oldF || !oldF.plannedCompletionAt || !newF.plannedCompletionAt) continue;
    const diffHours = Number(
      ((Date.parse(newF.plannedCompletionAt) - Date.parse(oldF.plannedCompletionAt)) / MS_PER_HOUR).toFixed(2),
    );
    if (diffHours > 0.05) {
      impactedExistingOrders.push({
        orderNumber: newF.orderNumber,
        customerName: newF.customerName,
        baselineCompletionAt: oldF.plannedCompletionAt,
        newCompletionAt: newF.plannedCompletionAt,
        delayAddedHours: diffHours,
      });
    }
  }

  return {
    feasibility,
    operations,
    whatIfSchedule,
    impactedExistingOrders,
  };
}
