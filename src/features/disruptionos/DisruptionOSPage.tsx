import React, { useState } from 'react';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatInTimezone } from '../../lib/scheduler/calendar';
import {
  runDisruptionRecoverySimulation,
  validateDisruption,
} from '../../lib/simulator/disruptionEngine';
import {
  PRIORITY_LABELS,
  type DisruptionEvent,
  type DisruptionSeverity,
  type DisruptionType,
  type OrderPriority,
  type OvertimeWindow,
  type PriorityOverride,
} from '../../types/domain';

export const DisruptionOSPage: React.FC = () => {
  const {
    workspace,
    baselineSchedule,
    anchorTimeMs,
    can,
    saveScenario,
    deleteScenario,
    setSelectedScenarioId,
    navigate,
    user,
  } = useWorkspace();

  const tz = workspace.factory.timezone;

  const [scenarioName, setScenarioName] = useState('CNC-02 Unplanned Spindle Outage');
  const [scenarioDesc, setScenarioDesc] = useState(
    'Simulates an unexpected 20-hour spindle failure on CNC-02 during peak production load and evaluates recovery strategies.',
  );

  // Event builder form
  const [disruptionType, setDisruptionType] = useState<DisruptionType>('MACHINE_BREAKDOWN');
  const [affectedMachineId, setAffectedMachineId] = useState<string>(
    workspace.machines.find((m) => m.machineCode === 'CNC-02')?.id ?? workspace.machines[0]?.id ?? '',
  );
  const [affectedShiftId, setAffectedShiftId] = useState<string>(workspace.shifts[0]?.id ?? '');
  const [affectedMaterialId, setAffectedMaterialId] = useState<string>(
    workspace.materials[1]?.id ?? workspace.materials[0]?.id ?? '',
  );
  const [affectedOrderId, setAffectedOrderId] = useState<string>(workspace.orders[0]?.id ?? '');
  const [startAt, setStartAt] = useState(
    new Date(anchorTimeMs + 2 * 3_600_000).toISOString().slice(0, 16),
  );
  const [endAt, setEndAt] = useState(
    new Date(anchorTimeMs + 24 * 3_600_000).toISOString().slice(0, 16),
  );
  const [revisedArrivalAt, setRevisedArrivalAt] = useState(
    new Date(anchorTimeMs + 42 * 3_600_000).toISOString().slice(0, 16),
  );
  const [severity, setSeverity] = useState<DisruptionSeverity>('CRITICAL');
  const [eventDesc, setEventDesc] = useState('CNC-02 spindle drive fault requiring bearing replacement.');

  // Urgent order fields
  const [urgentCustomer, setUrgentCustomer] = useState('Maruti Suzuki Tier-1 Expedite');
  const [urgentProductId, setUrgentProductId] = useState(workspace.products[0]?.id ?? '');
  const [urgentQty, setUrgentQty] = useState(250);
  const [urgentDueAt, setUrgentDueAt] = useState(
    new Date(anchorTimeMs + 32 * 3_600_000).toISOString().slice(0, 16),
  );
  const [urgentPriority, setUrgentPriority] = useState<OrderPriority>(1);

  // Multi-event staging list
  const [stagedEvents, setStagedEvents] = useState<DisruptionEvent[]>([]);

  // Optional custom overtime window & priority override
  const [useCustomOvertime, setUseCustomOvertime] = useState(false);
  const [otMachineId, setOtMachineId] = useState(
    workspace.machines.find((m) => m.machineCode === 'CNC-02')?.id ?? workspace.machines[0]?.id ?? '',
  );
  const [otStart, setOtStart] = useState(
    new Date(anchorTimeMs + 24 * 3_600_000).toISOString().slice(0, 16),
  );
  const [otEnd, setOtEnd] = useState(
    new Date(anchorTimeMs + 29 * 3_600_000).toISOString().slice(0, 16),
  );

  const [useCustomPrio, setUseCustomPrio] = useState(false);
  const [prioOrderId, setPrioOrderId] = useState(workspace.orders[1]?.id ?? workspace.orders[0]?.id ?? '');
  const [prioNewLevel, setPrioNewLevel] = useState<OrderPriority>(1);

  const [errors, setErrors] = useState<string[]>([]);

  const buildCurrentEvent = (): DisruptionEvent => {
    const id = `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    if (disruptionType === 'MATERIAL_DELAY') {
      return {
        id,
        disruptionType,
        affectedMaterialId,
        affectedOrderIds: affectedOrderId ? [affectedOrderId] : [],
        startAt: new Date(anchorTimeMs).toISOString(),
        endAt: new Date(revisedArrivalAt).toISOString(),
        revisedArrivalAt: new Date(revisedArrivalAt).toISOString(),
        severity,
        description: eventDesc || 'Incoming raw material shipment delayed.',
      };
    }
    if (disruptionType === 'SHIFT_SHORTAGE') {
      return {
        id,
        disruptionType,
        affectedShiftId,
        affectedMachineId: affectedMachineId || undefined,
        startAt: new Date(startAt).toISOString(),
        endAt: new Date(endAt).toISOString(),
        severity,
        description:
          eventDesc ||
          'Shift-capacity shortage simulation (unavailable machine shift interval).',
      };
    }
    if (disruptionType === 'URGENT_ORDER') {
      return {
        id,
        disruptionType,
        startAt: new Date(anchorTimeMs).toISOString(),
        endAt: new Date(urgentDueAt).toISOString(),
        severity,
        description: eventDesc || `Urgent expedite order from ${urgentCustomer}`,
        urgentOrder: {
          orderNumber: `URG-${Math.floor(100 + Math.random() * 899)}`,
          customerName: urgentCustomer,
          productId: urgentProductId,
          quantity: Math.max(1, Number(urgentQty) || 100),
          requestedDueAt: new Date(urgentDueAt).toISOString(),
          priority: urgentPriority,
        },
      };
    }
    return {
      id,
      disruptionType,
      affectedMachineId,
      startAt: new Date(startAt).toISOString(),
      endAt: new Date(endAt).toISOString(),
      severity,
      description: eventDesc || `${disruptionType.replace('_', ' ')} on machine.`,
    };
  };

  const handleStageEvent = () => {
    const ev = buildCurrentEvent();
    const check = validateDisruption([ev], workspace);
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors([]);
    setStagedEvents((prev) => [...prev, ev]);
  };

  const handleRunSimulation = (e: React.FormEvent) => {
    e.preventDefault();
    const eventsToRun = stagedEvents.length > 0 ? stagedEvents : [buildCurrentEvent()];
    const check = validateDisruption(eventsToRun, workspace);
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors([]);

    const customOvertimeWindows: OvertimeWindow[] = useCustomOvertime
      ? [
          {
            id: `custom-ot-${Date.now().toString(36)}`,
            machineId: otMachineId,
            startAt: new Date(otStart).toISOString(),
            endAt: new Date(otEnd).toISOString(),
            overtimeCostPerHour:
              workspace.machines.find((m) => m.id === otMachineId)?.overtimeCostPerHour ?? null,
          },
        ]
      : [];

    const customPriorityOverrides: PriorityOverride[] = useCustomPrio
      ? [{ orderId: prioOrderId, newPriority: prioNewLevel }]
      : [];

    const scenario = runDisruptionRecoverySimulation({
      scenarioId: `scen-${Date.now().toString(36)}`,
      scenarioName: scenarioName.trim() || 'Disruption Scenario',
      description: scenarioDesc.trim(),
      workspace,
      baselineSchedule,
      events: eventsToRun,
      customOvertimeWindows,
      customPriorityOverrides,
      anchorTimeMs,
      createdBy: user?.displayName || 'Production Planner',
    });

    saveScenario(scenario);
    setSelectedScenarioId(scenario.id);
    navigate('/scenarios');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            DisruptionOS — Factory Disruption Simulator
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Simulate machine breakdowns, material delays, shift capacity shortages, or urgent orders without modifying the live baseline schedule.
          </p>
        </div>
        {workspace.scenarios.length > 0 && (
          <button
            type="button"
            onClick={() => navigate('/scenarios')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-[#172033] hover:bg-slate-50"
          >
            <span>Open Scenario Comparison</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Simulation Builder (7 cols) */}
        <form
          onSubmit={handleRunSimulation}
          className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7 space-y-5 text-xs"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-[#172033]">Configure Disruption Scenario</h2>
            <p className="mt-0.5 text-slate-500">
              Completed shop-floor operations remain frozen. Unmitigated impact is compared against 4 recovery strategies.
            </p>
          </div>

          {errors.length > 0 && (
            <div className="rounded-md border border-red-200 bg-red-50/50 p-3 text-[#B91C1C]">
              {errors.map((err, i) => (
                <p key={i}>{err}</p>
              ))}
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label htmlFor="scen-name" className="block font-medium text-slate-700 mb-1">
                Scenario Name
              </label>
              <input
                id="scen-name"
                type="text"
                required
                value={scenarioName}
                onChange={(e) => setScenarioName(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5"
              />
            </div>

            <div>
              <label htmlFor="scen-desc" className="block font-medium text-slate-700 mb-1">
                Operational Context
              </label>
              <textarea
                id="scen-desc"
                rows={2}
                value={scenarioDesc}
                onChange={(e) => setScenarioDesc(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5"
              />
            </div>
          </div>

          {/* Event Type Selector */}
          <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-[#172033]">Disruption Event Parameters</p>
              <button
                type="button"
                onClick={handleStageEvent}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-[#172033] hover:bg-slate-50"
              >
                <Plus className="h-3 w-3" />
                <span>Add to Multi-Event Scenario</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="evt-type" className="block font-medium text-slate-700 mb-1">
                  Disruption Type
                </label>
                <select
                  id="evt-type"
                  value={disruptionType}
                  onChange={(e) => setDisruptionType(e.target.value as DisruptionType)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="MACHINE_BREAKDOWN">Machine Breakdown</option>
                  <option value="MACHINE_MAINTENANCE">Unplanned Maintenance</option>
                  <option value="MATERIAL_DELAY">Raw Material Delivery Delay</option>
                  <option value="SHIFT_SHORTAGE">Worker / Shift Capacity Shortage</option>
                  <option value="URGENT_ORDER">Urgent Customer Order Injection</option>
                </select>
              </div>
              <div>
                <label htmlFor="evt-sev" className="block font-medium text-slate-700 mb-1">
                  Severity
                </label>
                <select
                  id="evt-sev"
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as DisruptionSeverity)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="CRITICAL">Critical</option>
                  <option value="HIGH">High</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="LOW">Low</option>
                </select>
              </div>
            </div>

            {(disruptionType === 'MACHINE_BREAKDOWN' ||
              disruptionType === 'MACHINE_MAINTENANCE') && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="evt-mach" className="block font-medium text-slate-700 mb-1">
                    Affected Machine
                  </label>
                  <select
                    id="evt-mach"
                    value={affectedMachineId}
                    onChange={(e) => setAffectedMachineId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                  >
                    {workspace.machines.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.machineCode} — {m.machineName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="evt-start" className="block font-medium text-slate-700 mb-1">
                    Breakdown Start (UTC)
                  </label>
                  <input
                    id="evt-start"
                    type="datetime-local"
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="evt-end" className="block font-medium text-slate-700 mb-1">
                    Expected Repair End (UTC)
                  </label>
                  <input
                    id="evt-end"
                    type="datetime-local"
                    value={endAt}
                    onChange={(e) => setEndAt(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                  />
                </div>
              </div>
            )}

            {disruptionType === 'MATERIAL_DELAY' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="evt-mat" className="block font-medium text-slate-700 mb-1">
                    Delayed Material
                  </label>
                  <select
                    id="evt-mat"
                    value={affectedMaterialId}
                    onChange={(e) => setAffectedMaterialId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5"
                  >
                    {workspace.materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.materialCode} — {m.materialName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="evt-mat-ord" className="block font-medium text-slate-700 mb-1">
                    Affected Order
                  </label>
                  <select
                    id="evt-mat-ord"
                    value={affectedOrderId}
                    onChange={(e) => setAffectedOrderId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                  >
                    {workspace.orders
                      .filter((o) => o.status !== 'CANCELLED')
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.orderNumber} ({o.customerName})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="evt-mat-eta" className="block font-medium text-slate-700 mb-1">
                    Revised Arrival (UTC)
                  </label>
                  <input
                    id="evt-mat-eta"
                    type="datetime-local"
                    value={revisedArrivalAt}
                    onChange={(e) => setRevisedArrivalAt(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                  />
                </div>
              </div>
            )}

            {disruptionType === 'SHIFT_SHORTAGE' && (
              <div className="space-y-2.5">
                <p className="text-slate-600">
                  Modeled as a shift-capacity simulation removing active working intervals for the affected shift (not individual operator skill rostering).
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="evt-shift" className="block font-medium text-slate-700 mb-1">
                      Affected Shift
                    </label>
                    <select
                      id="evt-shift"
                      value={affectedShiftId}
                      onChange={(e) => setAffectedShiftId(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5"
                    >
                      {workspace.shifts.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="evt-sh-start" className="block font-medium text-slate-700 mb-1">
                      Period Start (UTC)
                    </label>
                    <input
                      id="evt-sh-start"
                      type="datetime-local"
                      value={startAt}
                      onChange={(e) => setStartAt(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="evt-sh-end" className="block font-medium text-slate-700 mb-1">
                      Period End (UTC)
                    </label>
                    <input
                      id="evt-sh-end"
                      type="datetime-local"
                      value={endAt}
                      onChange={(e) => setEndAt(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                    />
                  </div>
                </div>
              </div>
            )}

            {disruptionType === 'URGENT_ORDER' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Customer</label>
                  <input
                    type="text"
                    value={urgentCustomer}
                    onChange={(e) => setUrgentCustomer(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Product</label>
                  <select
                    value={urgentProductId}
                    onChange={(e) => setUrgentProductId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    {workspace.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Quantity & Priority</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      value={urgentQty}
                      onChange={(e) => setUrgentQty(Number(e.target.value))}
                      className="w-1/2 rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                    />
                    <select
                      value={urgentPriority}
                      onChange={(e) => setUrgentPriority(Number(e.target.value) as OrderPriority)}
                      className="w-1/2 rounded-md border border-slate-300 bg-white px-2 py-1.5"
                    >
                      {([1, 2, 3] as OrderPriority[]).map((p) => (
                        <option key={p} value={p}>
                          P{p} · {PRIORITY_LABELS[p]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Requested Due Date (UTC)
                  </label>
                  <input
                    type="datetime-local"
                    value={urgentDueAt}
                    onChange={(e) => setUrgentDueAt(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="evt-desc" className="block font-medium text-slate-700 mb-1">
                Event Notes
              </label>
              <input
                id="evt-desc"
                type="text"
                value={eventDesc}
                onChange={(e) => setEventDesc(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </div>

            {stagedEvents.length > 0 && (
              <div className="border-t border-slate-200 pt-3 space-y-1.5">
                <p className="font-semibold text-[#172033]">
                  Staged Simultaneous Events ({stagedEvents.length})
                </p>
                {stagedEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between rounded border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    <span>
                      <strong className="font-mono">{ev.disruptionType}</strong> · {ev.description}
                    </span>
                    <button
                      type="button"
                      onClick={() => setStagedEvents((prev) => prev.filter((x) => x.id !== ev.id))}
                      aria-label="Remove staged event"
                      className="text-slate-400 hover:text-[#B91C1C]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Optional Custom Recovery Overrides */}
          <div className="space-y-2.5">
            <label className="flex items-center gap-2 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={useCustomOvertime}
                onChange={(e) => setUseCustomOvertime(e.target.checked)}
              />
              <span>Specify custom temporary overtime window (otherwise auto-generated for Strategy B & D)</span>
            </label>
            {useCustomOvertime && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 rounded border border-slate-200 bg-[#F8FAFC] p-3">
                <select
                  value={otMachineId}
                  onChange={(e) => setOtMachineId(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                >
                  {workspace.machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.machineCode}
                    </option>
                  ))}
                </select>
                <input
                  type="datetime-local"
                  value={otStart}
                  onChange={(e) => setOtStart(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                />
                <input
                  type="datetime-local"
                  value={otEnd}
                  onChange={(e) => setOtEnd(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                />
              </div>
            )}

            <label className="flex items-center gap-2 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={useCustomPrio}
                onChange={(e) => setUseCustomPrio(e.target.checked)}
              />
              <span>Specify custom order reprioritization override (otherwise auto-targets delayed orders)</span>
            </label>
            {useCustomPrio && (
              <div className="grid grid-cols-2 gap-2 rounded border border-slate-200 bg-[#F8FAFC] p-3">
                <select
                  value={prioOrderId}
                  onChange={(e) => setPrioOrderId(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                >
                  {workspace.orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orderNumber} (P{o.priority})
                    </option>
                  ))}
                </select>
                <select
                  value={prioNewLevel}
                  onChange={(e) => setPrioNewLevel(Number(e.target.value) as OrderPriority)}
                  className="rounded border border-slate-300 bg-white px-2 py-1"
                >
                  {([1, 2, 3, 4, 5] as OrderPriority[]).map((p) => (
                    <option key={p} value={p}>
                      Set to P{p} · {PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            {!can('RUN_SIMULATION') && (
              <span className="text-[#B45309]">
                Switch role to Owner/Admin or Planner to run simulations.
              </span>
            )}
            <button
              type="submit"
              disabled={!can('RUN_SIMULATION')}
              className="rounded-md bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#152B47] disabled:opacity-50"
            >
              Run Disruption & Recovery Analysis
            </button>
          </div>
        </form>

        {/* Right: Saved Scenarios Registry (5 cols) */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-[#172033]">
              Saved Disruption Scenarios ({workspace.scenarios.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Inspect stored simulations, compare recovery options, or approve a plan.
            </p>
          </div>

          {workspace.scenarios.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No saved scenarios yet. Configure a disruption on the left to evaluate recovery options.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {workspace.scenarios.map((scen) => {
                const disrupted = scen.candidates.find((c) => c.strategy === 'DISRUPTED');
                const recommended = scen.candidates.find(
                  (c) => c.strategy === scen.recommendedStrategy,
                );
                return (
                  <div key={scen.id} className="py-3.5 space-y-2 first:pt-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#172033]">{scen.scenarioName}</p>
                        <p className="mt-0.5 text-slate-500 font-mono tabular-nums">
                          {scen.primaryDisruptionType.replace('_', ' ')} · {scen.events.length}{' '}
                          event{scen.events.length === 1 ? '' : 's'} ·{' '}
                          {formatInTimezone(scen.createdAt, tz)}
                        </p>
                      </div>
                      <span
                        className={`font-medium whitespace-nowrap ${
                          scen.status === 'APPLIED' ? 'text-[#15803D]' : 'text-slate-600'
                        }`}
                      >
                        {scen.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded bg-[#F8FAFC] border border-slate-100 p-2.5 font-mono tabular-nums">
                      <div>
                        <span className="font-sans text-slate-500 block">Unmitigated Late</span>
                        <span className="font-semibold text-[#B91C1C]">
                          {disrupted?.schedule.metrics.lateOrders ?? 0} orders (
                          {disrupted?.schedule.metrics.totalWeightedTardiness.toFixed(1) ?? 0} wt)
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500 block">Top Recovery</span>
                        <span className="font-semibold text-[#15803D]">
                          {recommended?.strategy.replace('_', ' ')} (
                          {recommended?.schedule.metrics.lateOrders ?? 0} late)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedScenarioId(scen.id);
                          navigate('/scenarios');
                        }}
                        className="font-medium text-[#1E3A5F] hover:underline"
                      >
                        Compare Recovery Plans →
                      </button>
                      {can('RUN_SIMULATION') && (
                        <button
                          type="button"
                          onClick={() => deleteScenario(scen.id)}
                          aria-label={`Delete scenario ${scen.scenarioName}`}
                          className="text-slate-400 hover:text-[#B91C1C]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
