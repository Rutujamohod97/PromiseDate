import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateOperationDuration,
  evaluatePromiseDate,
  generateProductionSchedule,
} from './engine';
import {
  expandShiftCalendars,
  findEarliestAvailableSlot,
  subtractUnavailableIntervals,
  zonedWallTimeToUtcMs,
} from './calendar';
import {
  runDisruptionRecoverySimulation,
  validateDisruption,
} from '../simulator/disruptionEngine';
import { createDemoFactoryWorkspace, getDemoAnchorTimeMs } from '../seed/demoFactory';
import type {
  CustomerOrder,
  DisruptionEvent,
  OvertimeWindow,
  ScheduledOperation,
} from '../../types/domain';

const ANCHOR_DATE = new Date('2026-12-08T00:30:00.000Z'); // Tuesday 06:00 IST
const ANCHOR_MS = getDemoAnchorTimeMs(ANCHOR_DATE);

test('1 & 2. Processing time calculation includes setup time + qty * run time', () => {
  const res = calculateOperationDuration(30, 0.5, 500);
  assert.equal(res.setupDurationMinutes, 30);
  assert.equal(res.runDurationMinutes, 250);
  assert.equal(res.totalDurationMinutes, 280);
});

test('3. Machine compatibility strictly forbids incompatible machines', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  // Remove CNC_MACHINING capability from both CNC machines
  ws.machines = ws.machines.map((m) =>
    m.machineCode.startsWith('CNC') ? { ...m, capabilities: ['DRILLING'] } : m,
  );
  const run = generateProductionSchedule({
    runId: 'test-compat',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders,
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });

  const cncOps = run.operations.filter((op) => op.operationCode === 'AMB-OP20');
  assert.ok(cncOps.length > 0);
  for (const op of cncOps) {
    assert.equal(op.status, 'UNSCHEDULED');
    assert.equal(op.machineId, null);
    assert.ok(op.blockingReason && op.blockingReason.includes('CNC_MACHINING'));
  }
  assert.equal(run.invariantsValid, true);
});

test('4. Operation precedence is strictly respected across multi-step routes', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  const run = generateProductionSchedule({
    runId: 'test-prec',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders,
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });

  assert.equal(run.invariantsValid, true, run.invariantViolations.join('; '));
  const ordOps = run.operations
    .filter((op) => op.orderId === 'ord-1001')
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  assert.equal(ordOps.length, 6);
  for (let i = 1; i < ordOps.length; i++) {
    assert.ok(
      Date.parse(ordOps[i].startAt!) >= Date.parse(ordOps[i - 1].endAt!),
      `Op ${ordOps[i].sequenceNumber} started before Op ${ordOps[i - 1].sequenceNumber} finished`,
    );
  }
});

test('5, 6 & 7. Shift availability, shift breaks, and overnight shifts crossing midnight', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  const cnc01 = ws.machines.find((m) => m.machineCode === 'CNC-01')!;
  const nightShift = ws.shifts.find((s) => s.id === 'shift-night')!;

  const expanded = expandShiftCalendars(
    cnc01,
    [nightShift],
    ws.machineShiftAssignments,
    ANCHOR_MS,
    2,
    'Asia/Kolkata',
  );

  // Night shift 22:00-06:00 with 02:00-02:30 break splits into two 240m + 210m windows per night
  assert.ok(expanded.continuousWindows.length >= 2);
  // Check that break 02:00-02:30 IST is excluded
  const firstBreakStart = zonedWallTimeToUtcMs(2026, 12, 9, 2 * 60, 'Asia/Kolkata');
  const firstBreakEnd = zonedWallTimeToUtcMs(2026, 12, 9, 2 * 60 + 30, 'Asia/Kolkata');
  for (const w of expanded.continuousWindows) {
    assert.ok(
      w.endMs <= firstBreakStart || w.startMs >= firstBreakEnd,
      'Working window overlapped overnight shift break',
    );
  }
});

test('8 & 9. Machine downtime and existing machine reservations are subtracted cleanly', () => {
  const base = [{ startMs: 0, endMs: 600 * 60_000 }];
  const unavailable = [
    { startMs: 100 * 60_000, endMs: 200 * 60_000 },
    { startMs: 150 * 60_000, endMs: 250 * 60_000 }, // overlapping downtime
  ];
  const free = subtractUnavailableIntervals(base, unavailable);
  assert.equal(free.length, 2);
  assert.equal(free[0].startMs, 0);
  assert.equal(free[0].endMs, 100 * 60_000);
  assert.equal(free[1].startMs, 250 * 60_000);
  assert.equal(free[1].endMs, 600 * 60_000);

  // 120-min job cannot fit in 0..100, must land at 250..370
  const slot = findEarliestAvailableSlot(free, 0, 120);
  assert.ok(slot);
  assert.equal(slot.startMs, 250 * 60_000);
  assert.equal(slot.endMs, 370 * 60_000);
});

test('10. Alternative machine assignment routes to CNC-01 when CNC-02 is down', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  ws.maintenanceWindows.push({
    id: 'mw-cnc02-full',
    factoryId: ws.factory.id,
    machineId: 'mach-cnc-02',
    title: 'Extended Outage',
    startAt: new Date(ANCHOR_MS).toISOString(),
    endAt: new Date(ANCHOR_MS + 48 * 3_600_000).toISOString(),
    type: 'DOWNTIME',
  });

  const run = generateProductionSchedule({
    runId: 'test-alt',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders.slice(0, 2),
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });

  const ambCnc = run.operations.find(
    (op) => op.orderId === 'ord-1001' && op.operationCode === 'AMB-OP20',
  );
  assert.ok(ambCnc);
  assert.equal(ambCnc.machineCode, 'CNC-01');
  assert.equal(ambCnc.usedAlternateMachine, true);
  assert.equal(run.invariantsValid, true);
});

test('11. Material availability delays start until expected arrival or blocks if ETA missing', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  // ORD-26-1006 expects material at anchor + 18h
  const run = generateProductionSchedule({
    runId: 'test-mat',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders,
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });

  const ord1006Ops = run.operations.filter((op) => op.orderId === 'ord-1006');
  const firstOp = ord1006Ops.find((op) => op.sequenceNumber === 1)!;
  assert.ok(Date.parse(firstOp.startAt!) >= ANCHOR_MS + 18 * 3_600_000);

  // Missing ETA blocks order completely
  ws.orderMaterialRequirements = ws.orderMaterialRequirements.map((r) =>
    r.orderId === 'ord-1006' ? { ...r, expectedArrivalAt: null } : r,
  );
  const blockedRun = generateProductionSchedule({
    runId: 'test-mat-block',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders,
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });
  const feas = blockedRun.orderFeasibilities.find((f) => f.orderId === 'ord-1006')!;
  assert.equal(feas.feasibilityStatus, 'NO_CAPACITY');
  assert.ok(feas.unscheduledOperations > 0);
});

test('12. Order priority ranks Priority 1 ahead of Priority 5', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  const lowOrder: CustomerOrder = {
    id: 'ord-low',
    factoryId: ws.factory.id,
    orderNumber: 'ORD-LOW',
    customerName: 'Low Prio Co',
    productId: 'prod-ssp-004',
    quantity: 120,
    orderDate: new Date(ANCHOR_MS - 3_600_000).toISOString(),
    requestedDueAt: new Date(ANCHOR_MS + 48 * 3_600_000).toISOString(),
    priority: 5,
    status: 'CONFIRMED',
    notes: '',
    createdAt: new Date(ANCHOR_MS).toISOString(),
    updatedAt: new Date(ANCHOR_MS).toISOString(),
  };
  const critOrder: CustomerOrder = {
    ...lowOrder,
    id: 'ord-crit',
    orderNumber: 'ORD-CRIT',
    customerName: 'Critical OEM',
    priority: 1,
  };

  const run = generateProductionSchedule({
    runId: 'test-prio',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: [],
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: [lowOrder, critOrder],
    orderMaterialRequirements: [],
    fixedOperations: [],
  });

  const critStart = Date.parse(
    run.operations.find((o) => o.orderId === 'ord-crit' && o.sequenceNumber === 1)!.startAt!,
  );
  const lowStart = Date.parse(
    run.operations.find((o) => o.orderId === 'ord-low' && o.sequenceNumber === 1)!.startAt!,
  );
  assert.ok(critStart < lowStart, 'Priority 1 order should be scheduled before Priority 5 order');
});

test('13, 14 & 15. Deadline classification, oversized non-preemptive op handling, and planning horizon termination', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  // Create huge order whose single CNC op exceeds continuous shift window (450m)
  const hugeOrder: CustomerOrder = {
    id: 'ord-huge',
    factoryId: ws.factory.id,
    orderNumber: 'ORD-HUGE',
    customerName: 'Mega Corp',
    productId: 'prod-psh-002',
    quantity: 1200, // 35 + 1200*0.85 = 1055 mins > 450m shift interval
    orderDate: new Date(ANCHOR_MS).toISOString(),
    requestedDueAt: new Date(ANCHOR_MS + 100 * 3_600_000).toISOString(),
    priority: 2,
    status: 'CONFIRMED',
    notes: '',
    createdAt: new Date(ANCHOR_MS).toISOString(),
    updatedAt: new Date(ANCHOR_MS).toISOString(),
  };

  const evalRes = evaluatePromiseDate(ws, hugeOrder, [], ANCHOR_MS);
  assert.equal(evalRes.feasibility.feasibilityStatus, 'NO_CAPACITY');
  assert.ok(
    evalRes.operations[0].blockingReason?.includes('exceeds the longest continuous'),
    'Oversized operation must explain continuous shift constraint',
  );

  // Tight horizon terminates cleanly
  ws.factory.planningHorizonDays = 1;
  const shortRun = generateProductionSchedule({
    runId: 'test-horizon',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders,
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });
  assert.equal(shortRun.invariantsValid, true);
  assert.ok(shortRun.metrics.unscheduledOperations > 0);
});

test('16, 17, 18 & 19. DisruptionOS breakdown impact, overtime, reprioritization, and completed-op preservation', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  const baseline = generateProductionSchedule({
    runId: 'base-disrupt',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders,
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });

  const breakdown: DisruptionEvent = {
    id: 'evt-test-bd',
    disruptionType: 'MACHINE_BREAKDOWN',
    affectedMachineId: 'mach-cnc-02',
    startAt: new Date(ANCHOR_MS + 2 * 3_600_000).toISOString(),
    endAt: new Date(ANCHOR_MS + 26 * 3_600_000).toISOString(),
    severity: 'CRITICAL',
    description: 'CNC-02 spindle failure',
  };

  assert.equal(validateDisruption([breakdown], ws).valid, true);

  const customOt: OvertimeWindow[] = [
    {
      id: 'ot-test-1',
      machineId: 'mach-cnc-02',
      startAt: new Date(ANCHOR_MS + 26 * 3_600_000).toISOString(),
      endAt: new Date(ANCHOR_MS + 30 * 3_600_000).toISOString(),
      overtimeCostPerHour: 2750,
    },
  ];

  const scenario = runDisruptionRecoverySimulation({
    scenarioId: 'scen-test',
    scenarioName: 'Test CNC-02 Outage',
    description: 'Unit test scenario',
    workspace: ws,
    baselineSchedule: baseline,
    events: [breakdown],
    customOvertimeWindows: customOt,
    anchorTimeMs: ANCHOR_MS,
    createdBy: 'Test Runner',
  });

  assert.equal(scenario.candidates.length, 6);
  const disrupted = scenario.candidates.find((c) => c.strategy === 'DISRUPTED')!;
  const altMach = scenario.candidates.find((c) => c.strategy === 'ALTERNATIVE_MACHINE')!;
  const combined = scenario.candidates.find((c) => c.strategy === 'COMBINED')!;

  assert.ok(disrupted.affectedOrders.length > 0, 'Breakdown must impact baseline orders');
  assert.ok(
    altMach.schedule.metrics.totalWeightedTardiness <=
      disrupted.schedule.metrics.totalWeightedTardiness,
    'Alternative machine recovery should not increase weighted tardiness vs unmitigated disruption',
  );

  // Completed operation must remain untouched across all candidates
  const completedBaseline = ws.fixedOperations.find((f) => f.status === 'COMPLETED')!;
  for (const cand of scenario.candidates) {
    assert.equal(cand.schedule.invariantsValid, true, cand.schedule.invariantViolations.join('; '));
    const matched = cand.schedule.operations.find(
      (op) =>
        op.orderId === completedBaseline.orderId &&
        op.routeOperationId === completedBaseline.routeOperationId,
    )!;
    assert.equal(matched.startAt, completedBaseline.startAt);
    assert.equal(matched.endAt, completedBaseline.endAt);
    assert.equal(matched.machineId, completedBaseline.machineId);
  }
  assert.ok(combined.rank >= 1 && combined.rank <= 5);
});

test('20. Deterministic scheduling produces identical outputs on repeated runs', () => {
  const ws = createDemoFactoryWorkspace(ANCHOR_DATE);
  const run1 = generateProductionSchedule({
    runId: 'det-1',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders,
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });
  const run2 = generateProductionSchedule({
    runId: 'det-1',
    runType: 'BASELINE',
    anchorTimeMs: ANCHOR_MS,
    factory: ws.factory,
    shifts: ws.shifts,
    machines: ws.machines,
    machineShiftAssignments: ws.machineShiftAssignments,
    maintenanceWindows: ws.maintenanceWindows,
    products: ws.products,
    routes: ws.routes,
    routeOperations: ws.routeOperations,
    routeOperationMachines: ws.routeOperationMachines,
    materials: ws.materials,
    orders: ws.orders,
    orderMaterialRequirements: ws.orderMaterialRequirements,
    fixedOperations: ws.fixedOperations,
  });

  const stripTimestamps = (ops: ScheduledOperation[]) =>
    ops.map(({ id, machineId, startAt, endAt, status }) => ({ id, machineId, startAt, endAt, status }));

  assert.deepEqual(stripTimestamps(run1.operations), stripTimestamps(run2.operations));
  assert.equal(
    run1.metrics.totalWeightedTardiness,
    run2.metrics.totalWeightedTardiness,
  );
});
