import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatInTimezone } from '../../lib/scheduler/calendar';
import type {
  Machine,
  MachineStatus,
  RouteOperation,
  RouteOperationMachine,
} from '../../types/domain';

type ResourceTab = 'MACHINES' | 'SHIFTS' | 'PRODUCTS_ROUTES' | 'MATERIALS';

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatMinuteOfDay(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const FactoryResourcesPage: React.FC = () => {
  const {
    workspace,
    anchorTimeMs,
    can,
    addMachine,
    updateMachine,
    addShift,
    updateShift,
    addMaintenanceWindow,
    deleteMaintenanceWindow,
    addProduct,
    saveRouteOperations,
    addMaterial,
    updateMaterial,
  } = useWorkspace();

  const tz = workspace.factory.timezone;
  const [tab, setTab] = useState<ResourceTab>('MACHINES');

  // Machine modal
  const [machineModalOpen, setMachineModalOpen] = useState(false);
  const [editingMachine, setEditingMachine] = useState<Machine | null>(null);
  const [machineForm, setMachineForm] = useState({
    machineCode: '',
    machineName: '',
    machineType: 'CNC Machining',
    capabilitiesText: 'CNC_MACHINING',
    hourlyOperatingCost: '1800',
    overtimeCostPerHour: '2500',
    status: 'AVAILABLE' as MachineStatus,
    shiftIds: ['shift-morning', 'shift-afternoon'] as string[],
  });

  // Maintenance form
  const [maintForm, setMaintForm] = useState({
    machineId: workspace.machines[0]?.id ?? '',
    title: 'Preventive Spindle Inspection',
    startAt: new Date(anchorTimeMs + 36 * 3_600_000).toISOString().slice(0, 16),
    endAt: new Date(anchorTimeMs + 39 * 3_600_000).toISOString().slice(0, 16),
    type: 'MAINTENANCE' as 'MAINTENANCE' | 'DOWNTIME',
  });

  // Shift form
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [shiftForm, setShiftForm] = useState({
    name: 'Weekend Support Shift',
    weekdays: [6, 0] as number[],
    startHour: 8,
    endHour: 16,
    breakStartHour: 12,
    breakDurationMin: 30,
  });

  // Product & Route Editor state
  const [selectedProductId, setSelectedProductId] = useState<string>(
    workspace.products[0]?.id ?? '',
  );
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productForm, setProductForm] = useState({
    sku: '',
    name: '',
    description: '',
    unitOfMeasure: 'Pieces',
  });

  // Material modal
  const [materialModalOpen, setMaterialModalOpen] = useState(false);
  const [materialForm, setMaterialForm] = useState({
    materialCode: '',
    materialName: '',
    unitOfMeasure: 'kg',
    currentStock: 500,
    minimumStock: 200,
  });

  // Route operations for currently selected product
  const activeRoute = useMemo(
    () => workspace.routes.find((r) => r.productId === selectedProductId && r.isActive),
    [workspace.routes, selectedProductId],
  );

  const currentRouteOps = useMemo(() => {
    if (!activeRoute) return [];
    return workspace.routeOperations
      .filter((op) => op.routeId === activeRoute.id)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  }, [workspace.routeOperations, activeRoute]);

  const [newOpForm, setNewOpForm] = useState({
    operationCode: 'OP-NEW',
    operationName: '',
    requiredCapability: 'CNC_MACHINING',
    setupTimeMinutes: 20,
    runTimeMinutesPerUnit: 0.4,
    primaryMachineId: workspace.machines[0]?.id ?? '',
    alternateMachineId: '',
  });

  const openMachineModal = (m?: Machine) => {
    if (m) {
      setEditingMachine(m);
      const assigned = workspace.machineShiftAssignments
        .filter((a) => a.machineId === m.id)
        .map((a) => a.shiftId);
      setMachineForm({
        machineCode: m.machineCode,
        machineName: m.machineName,
        machineType: m.machineType,
        capabilitiesText: m.capabilities.join(', '),
        hourlyOperatingCost: m.hourlyOperatingCost !== null ? String(m.hourlyOperatingCost) : '',
        overtimeCostPerHour: m.overtimeCostPerHour !== null ? String(m.overtimeCostPerHour) : '',
        status: m.status,
        shiftIds: assigned,
      });
    } else {
      setEditingMachine(null);
      setMachineForm({
        machineCode: `CNC-0${workspace.machines.length + 1}`,
        machineName: '',
        machineType: 'CNC Machining',
        capabilitiesText: 'CNC_MACHINING',
        hourlyOperatingCost: '1850',
        overtimeCostPerHour: '2600',
        status: 'AVAILABLE',
        shiftIds: workspace.shifts.slice(0, 2).map((s) => s.id),
      });
    }
    setMachineModalOpen(true);
  };

  const handleSaveMachine = (e: React.FormEvent) => {
    e.preventDefault();
    const caps = machineForm.capabilitiesText
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const opCost =
      machineForm.hourlyOperatingCost.trim() === ''
        ? null
        : Number(machineForm.hourlyOperatingCost);
    const otCost =
      machineForm.overtimeCostPerHour.trim() === ''
        ? null
        : Number(machineForm.overtimeCostPerHour);

    if (editingMachine) {
      updateMachine(
        editingMachine.id,
        {
          machineCode: machineForm.machineCode.trim(),
          machineName: machineForm.machineName.trim(),
          machineType: machineForm.machineType.trim(),
          capabilities: caps,
          hourlyOperatingCost: Number.isFinite(opCost) ? opCost : null,
          overtimeCostPerHour: Number.isFinite(otCost) ? otCost : null,
          status: machineForm.status,
          isActive: machineForm.status !== 'INACTIVE',
        },
        machineForm.shiftIds,
      );
    } else {
      addMachine(
        {
          machineCode: machineForm.machineCode.trim(),
          machineName: machineForm.machineName.trim() || machineForm.machineCode.trim(),
          machineType: machineForm.machineType.trim(),
          capabilities: caps.length > 0 ? caps : ['GENERAL'],
          hourlyOperatingCost: Number.isFinite(opCost) ? opCost : null,
          overtimeCostPerHour: Number.isFinite(otCost) ? otCost : null,
          status: machineForm.status,
          isActive: machineForm.status !== 'INACTIVE',
        },
        machineForm.shiftIds,
      );
    }
    setMachineModalOpen(false);
  };

  const handleAddMaintenance = (e: React.FormEvent) => {
    e.preventDefault();
    const s = Date.parse(maintForm.startAt);
    const en = Date.parse(maintForm.endAt);
    if (!maintForm.machineId || Number.isNaN(s) || Number.isNaN(en) || en <= s) return;
    addMaintenanceWindow({
      machineId: maintForm.machineId,
      title: maintForm.title.trim() || 'Maintenance Window',
      startAt: new Date(s).toISOString(),
      endAt: new Date(en).toISOString(),
      type: maintForm.type,
    });
  };

  const handleAddShift = (e: React.FormEvent) => {
    e.preventDefault();
    if (!shiftForm.name.trim() || shiftForm.weekdays.length === 0) return;
    addShift({
      name: shiftForm.name.trim(),
      weekdays: shiftForm.weekdays,
      startMinute: shiftForm.startHour * 60,
      endMinute: shiftForm.endHour * 60,
      breaks:
        shiftForm.breakDurationMin > 0
          ? [
              {
                id: `brk-${Date.now().toString(36)}`,
                name: 'Shift Break',
                startMinute: shiftForm.breakStartHour * 60,
                endMinute: shiftForm.breakStartHour * 60 + shiftForm.breakDurationMin,
              },
            ]
          : [],
      isActive: true,
    });
    setShiftModalOpen(false);
  };

  const handleAddProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!productForm.sku.trim() || !productForm.name.trim()) return;
    addProduct({
      sku: productForm.sku.trim().toUpperCase(),
      name: productForm.name.trim(),
      description: productForm.description.trim(),
      unitOfMeasure: productForm.unitOfMeasure.trim() || 'Pieces',
      isActive: true,
    });
    setProductForm({ sku: '', name: '', description: '', unitOfMeasure: 'Pieces' });
    setProductModalOpen(false);
  };

  const handleAddRouteOperation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoute || !newOpForm.operationName.trim() || !newOpForm.primaryMachineId) return;
    const newOpId = `rop-${Date.now().toString(36)}`;
    const nextSeq = currentRouteOps.length + 1;
    const newOp: RouteOperation = {
      id: newOpId,
      routeId: activeRoute.id,
      operationCode: newOpForm.operationCode.trim() || `OP-${nextSeq * 10}`,
      operationName: newOpForm.operationName.trim(),
      sequenceNumber: nextSeq,
      description: '',
      requiredCapability: newOpForm.requiredCapability.trim().toUpperCase(),
      setupTimeMinutes: Math.max(0, Number(newOpForm.setupTimeMinutes) || 0),
      runTimeMinutesPerUnit: Math.max(0, Number(newOpForm.runTimeMinutesPerUnit) || 0),
      allowAlternateMachine: true,
      isActive: true,
    };

    const existingMappings = workspace.routeOperationMachines.filter((m) =>
      currentRouteOps.some((o) => o.id === m.routeOperationId),
    );
    const newMappings: RouteOperationMachine[] = [
      ...existingMappings,
      {
        id: `rom-${newOpId}-1`,
        routeOperationId: newOpId,
        machineId: newOpForm.primaryMachineId,
        preferenceRank: 1,
      },
    ];
    if (newOpForm.alternateMachineId && newOpForm.alternateMachineId !== newOpForm.primaryMachineId) {
      newMappings.push({
        id: `rom-${newOpId}-2`,
        routeOperationId: newOpId,
        machineId: newOpForm.alternateMachineId,
        preferenceRank: 2,
      });
    }

    saveRouteOperations(selectedProductId, [...currentRouteOps, newOp], newMappings);
    setNewOpForm((f) => ({ ...f, operationName: '', operationCode: `OP-${(nextSeq + 1) * 10}` }));
  };

  const handleReorderRouteOp = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= currentRouteOps.length) return;
    const reordered = [...currentRouteOps];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(target, 0, moved);
    const renumbered = reordered.map((op, i) => ({ ...op, sequenceNumber: i + 1 }));
    const mappings = workspace.routeOperationMachines.filter((m) =>
      currentRouteOps.some((o) => o.id === m.routeOperationId),
    );
    saveRouteOperations(selectedProductId, renumbered, mappings);
  };

  const handleRemoveRouteOp = (opId: string) => {
    const remaining = currentRouteOps
      .filter((o) => o.id !== opId)
      .map((op, i) => ({ ...op, sequenceNumber: i + 1 }));
    const mappings = workspace.routeOperationMachines.filter((m) =>
      remaining.some((o) => o.id === m.routeOperationId),
    );
    saveRouteOperations(selectedProductId, remaining, mappings);
  };

  const handleAddMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!materialForm.materialCode.trim() || !materialForm.materialName.trim()) return;
    addMaterial({
      materialCode: materialForm.materialCode.trim().toUpperCase(),
      materialName: materialForm.materialName.trim(),
      unitOfMeasure: materialForm.unitOfMeasure.trim() || 'kg',
      currentStock: Math.max(0, Number(materialForm.currentStock) || 0),
      minimumStock: Math.max(0, Number(materialForm.minimumStock) || 0),
    });
    setMaterialForm({
      materialCode: '',
      materialName: '',
      unitOfMeasure: 'kg',
      currentStock: 500,
      minimumStock: 200,
    });
    setMaterialModalOpen(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            Factory Resources & Routing
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Configure machines, capabilities, shift calendars, product routes, and raw material stock.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1">
          {(
            [
              ['MACHINES', 'Machines'],
              ['SHIFTS', 'Shifts'],
              ['PRODUCTS_ROUTES', 'Products & Routes'],
              ['MATERIALS', 'Materials'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === id
                  ? 'bg-[#1E3A5F] text-white'
                  : 'text-slate-600 hover:text-[#172033]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: MACHINES & MAINTENANCE */}
      {tab === 'MACHINES' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#172033]">
                Production Machines ({workspace.machines.length})
              </h2>
              {can('MANAGE_RESOURCES') && (
                <button
                  type="button"
                  onClick={() => openMachineModal()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#152B47]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Machine</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-[#F8FAFC] text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Code</th>
                    <th className="px-4 py-2.5 font-medium">Machine Name</th>
                    <th className="px-4 py-2.5 font-medium">Capabilities</th>
                    <th className="px-4 py-2.5 font-medium">Assigned Shifts</th>
                    <th className="px-4 py-2.5 font-medium text-right">
                      Rate / OT ({workspace.factory.currency}/hr)
                    </th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {workspace.machines.map((m) => {
                    const assignedNames = workspace.machineShiftAssignments
                      .filter((a) => a.machineId === m.id)
                      .map((a) => workspace.shifts.find((s) => s.id === a.shiftId)?.name)
                      .filter(Boolean);

                    return (
                      <tr key={m.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-[#172033] whitespace-nowrap">
                          {m.machineCode}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#172033]">{m.machineName}</p>
                          <p className="text-slate-500">{m.machineType}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-600">
                          {m.capabilities.join(' · ')}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {assignedNames.length > 0 ? assignedNames.join(', ') : 'No shifts'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {m.hourlyOperatingCost !== null ? m.hourlyOperatingCost.toLocaleString() : '—'} /{' '}
                          {m.overtimeCostPerHour !== null ? m.overtimeCostPerHour.toLocaleString() : '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {can('REPORT_MACHINE_ISSUE') || can('MANAGE_RESOURCES') ? (
                            <select
                              aria-label={`Status for ${m.machineCode}`}
                              value={m.status}
                              onChange={(e) =>
                                updateMachine(m.id, {
                                  status: e.target.value as MachineStatus,
                                  isActive: e.target.value !== 'INACTIVE',
                                })
                              }
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium"
                            >
                              <option value="AVAILABLE">AVAILABLE</option>
                              <option value="RUNNING">RUNNING</option>
                              <option value="MAINTENANCE">MAINTENANCE</option>
                              <option value="DOWN">DOWN</option>
                              {can('MANAGE_RESOURCES') && (
                                <option value="INACTIVE">INACTIVE</option>
                              )}
                            </select>
                          ) : (
                            <span className="font-medium text-slate-700">{m.status}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {can('MANAGE_RESOURCES') && (
                            <button
                              type="button"
                              onClick={() => openMachineModal(m)}
                              className="text-[#1E3A5F] font-medium hover:underline"
                            >
                              Edit
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Maintenance & Downtime Windows */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2">
              <h2 className="text-sm font-semibold text-[#172033] border-b border-slate-100 pb-2.5">
                Scheduled Maintenance & Downtime Windows ({workspace.maintenanceWindows.length})
              </h2>
              {workspace.maintenanceWindows.length === 0 ? (
                <p className="py-6 text-xs text-slate-500">No planned maintenance windows configured.</p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100 text-xs">
                  {workspace.maintenanceWindows.map((mw) => {
                    const mach = workspace.machines.find((m) => m.id === mw.machineId);
                    return (
                      <div key={mw.id} className="flex items-center justify-between gap-4 py-2.5">
                        <div>
                          <p className="font-medium text-[#172033]">
                            <span className="font-mono">{mach?.machineCode ?? mw.machineId}</span> ·{' '}
                            {mw.title}
                          </p>
                          <p className="mt-0.5 font-mono tabular-nums text-slate-500">
                            {formatInTimezone(mw.startAt, tz)} → {formatInTimezone(mw.endAt, tz)} ·{' '}
                            {mw.type}
                          </p>
                        </div>
                        {can('MANAGE_RESOURCES') && (
                          <button
                            type="button"
                            onClick={() => deleteMaintenanceWindow(mw.id)}
                            aria-label={`Remove maintenance window ${mw.title}`}
                            className="rounded p-1 text-slate-400 hover:text-[#B91C1C]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {(can('MANAGE_RESOURCES') || can('REPORT_MACHINE_ISSUE')) && (
              <form
                onSubmit={handleAddMaintenance}
                className="rounded-lg border border-slate-200 bg-white p-5 space-y-3 text-xs"
              >
                <h3 className="text-sm font-semibold text-[#172033] border-b border-slate-100 pb-2">
                  Schedule Maintenance / Report Outage
                </h3>
                <div>
                  <label htmlFor="mw-mach" className="block font-medium text-slate-700 mb-1">
                    Machine
                  </label>
                  <select
                    id="mw-mach"
                    value={maintForm.machineId}
                    onChange={(e) => setMaintForm({ ...maintForm, machineId: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  >
                    {workspace.machines.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.machineCode} — {m.machineName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="mw-title" className="block font-medium text-slate-700 mb-1">
                    Reason / Title
                  </label>
                  <input
                    id="mw-title"
                    type="text"
                    required
                    value={maintForm.title}
                    onChange={(e) => setMaintForm({ ...maintForm, title: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="mw-start" className="block font-medium text-slate-700 mb-1">
                      Start (UTC)
                    </label>
                    <input
                      id="mw-start"
                      type="datetime-local"
                      value={maintForm.startAt}
                      onChange={(e) => setMaintForm({ ...maintForm, startAt: e.target.value })}
                      className="w-full rounded-md border border-slate-300 px-2 py-1 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="mw-end" className="block font-medium text-slate-700 mb-1">
                      End (UTC)
                    </label>
                    <input
                      id="mw-end"
                      type="datetime-local"
                      value={maintForm.endAt}
                      onChange={(e) => setMaintForm({ ...maintForm, endAt: e.target.value })}
                      className="w-full rounded-md border border-slate-300 px-2 py-1 font-mono"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full rounded-md bg-[#1E3A5F] px-3 py-2 font-medium text-white hover:bg-[#152B47]"
                >
                  Record Maintenance Window
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SHIFTS */}
      {tab === 'SHIFTS' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#172033]">
                Working Shift Calendars ({workspace.shifts.length})
              </h2>
              <p className="text-xs text-slate-500">
                Supports recurring weekly patterns, shift breaks, and overnight shifts crossing midnight ({tz}).
              </p>
            </div>
            {can('MANAGE_RESOURCES') && (
              <button
                type="button"
                onClick={() => setShiftModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#152B47]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Shift</span>
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {workspace.shifts.map((s) => {
              const crossesMidnight = s.endMinute <= s.startMinute;
              const assignedMachines = workspace.machineShiftAssignments
                .filter((a) => a.shiftId === s.id)
                .map((a) => workspace.machines.find((m) => m.id === a.machineId)?.machineCode)
                .filter(Boolean);
              return (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 text-xs">
                  <div className="space-y-1">
                    <p className="font-semibold text-[#172033]">
                      {s.name}
                      {crossesMidnight && (
                        <span className="ml-2 font-normal text-slate-500">· Overnight Shift</span>
                      )}
                    </p>
                    <p className="font-mono tabular-nums text-slate-600">
                      {formatMinuteOfDay(s.startMinute)} – {formatMinuteOfDay(s.endMinute)} ({tz}) · Days:{' '}
                      {s.weekdays.map((d) => WEEKDAY_NAMES[d]).join(', ')}
                    </p>
                    <p className="text-slate-500">
                      Breaks:{' '}
                      {s.breaks.length > 0
                        ? s.breaks
                            .map(
                              (b) =>
                                `${b.name} (${formatMinuteOfDay(b.startMinute)}–${formatMinuteOfDay(b.endMinute)})`,
                            )
                            .join(', ')
                        : 'None'}{' '}
                      · Assigned: {assignedMachines.length > 0 ? assignedMachines.join(', ') : 'None'}
                    </p>
                  </div>
                  {can('MANAGE_RESOURCES') && (
                    <button
                      type="button"
                      onClick={() => updateShift(s.id, { isActive: !s.isActive })}
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {s.isActive ? 'Active (Disable)' : 'Inactive (Enable)'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: PRODUCTS & PRODUCTION ROUTES */}
      {tab === 'PRODUCTS_ROUTES' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-semibold text-[#172033]">
                Products ({workspace.products.length})
              </h2>
              {can('MANAGE_RESOURCES') && (
                <button
                  type="button"
                  onClick={() => setProductModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-[#172033] hover:bg-slate-50"
                >
                  <Plus className="h-3 w-3" />
                  <span>Add</span>
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {workspace.products.map((p) => {
                const selected = p.id === selectedProductId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedProductId(p.id)}
                    className={`w-full rounded-md border p-3 text-left text-xs transition-colors ${
                      selected
                        ? 'border-[#1E3A5F] bg-[#F8FAFC]'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <p className="font-mono font-semibold text-[#172033]">{p.sku}</p>
                    <p className="mt-0.5 font-medium text-slate-700">{p.name}</p>
                    <p className="mt-0.5 text-slate-500 line-clamp-2">{p.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-8 space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-[#172033]">
                Production Routing: {activeRoute?.routeName ?? 'Select a Product'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Operations execute sequentially with strict precedence (Op N cannot begin until Op N-1 completes).
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Seq</th>
                    <th className="py-2 pr-3 font-medium">Operation</th>
                    <th className="py-2 pr-3 font-medium">Capability</th>
                    <th className="py-2 pr-3 font-medium text-right">Setup / Run</th>
                    <th className="py-2 pr-3 font-medium">Compatible Machines</th>
                    {can('MANAGE_RESOURCES') && (
                      <th className="py-2 text-right font-medium">Order</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {currentRouteOps.map((op, idx) => {
                    const mapped = workspace.routeOperationMachines
                      .filter((m) => m.routeOperationId === op.id)
                      .sort((a, b) => a.preferenceRank - b.preferenceRank)
                      .map((m) => {
                        const mach = workspace.machines.find((x) => x.id === m.machineId);
                        return mach
                          ? `${mach.machineCode}${m.preferenceRank > 1 ? ' (Alt)' : ''}`
                          : '';
                      })
                      .filter(Boolean);

                    return (
                      <tr key={op.id}>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-slate-600">
                          {op.sequenceNumber}
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-[#172033]">{op.operationName}</p>
                          <p className="font-mono text-slate-500">{op.operationCode}</p>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-600">
                          {op.requiredCapability}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {op.setupTimeMinutes}m / {op.runTimeMinutesPerUnit}m/u
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-700">
                          {mapped.join(', ') || 'None'}
                        </td>
                        {can('MANAGE_RESOURCES') && (
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleReorderRouteOp(idx, -1)}
                              aria-label={`Move ${op.operationName} up`}
                              className="rounded p-1 text-slate-500 hover:text-[#172033] disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === currentRouteOps.length - 1}
                              onClick={() => handleReorderRouteOp(idx, 1)}
                              aria-label={`Move ${op.operationName} down`}
                              className="rounded p-1 text-slate-500 hover:text-[#172033] disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveRouteOp(op.id)}
                              aria-label={`Delete ${op.operationName}`}
                              className="rounded p-1 text-slate-400 hover:text-[#B91C1C]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {can('MANAGE_RESOURCES') && activeRoute && (
              <form
                onSubmit={handleAddRouteOperation}
                className="rounded-md border border-slate-200 bg-[#F8FAFC] p-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3 text-xs"
              >
                <p className="sm:col-span-3 font-semibold text-[#172033]">
                  Append Routing Operation
                </p>
                <input
                  type="text"
                  required
                  placeholder="Operation name (e.g. Deburring)"
                  value={newOpForm.operationName}
                  onChange={(e) => setNewOpForm({ ...newOpForm, operationName: e.target.value })}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
                <input
                  type="text"
                  required
                  placeholder="Capability (e.g. CNC_MACHINING)"
                  value={newOpForm.requiredCapability}
                  onChange={(e) =>
                    setNewOpForm({ ...newOpForm, requiredCapability: e.target.value })
                  }
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    placeholder="Setup (m)"
                    aria-label="Setup minutes"
                    value={newOpForm.setupTimeMinutes}
                    onChange={(e) =>
                      setNewOpForm({ ...newOpForm, setupTimeMinutes: Number(e.target.value) })
                    }
                    className="w-1/2 rounded border border-slate-300 bg-white px-2 py-1.5 font-mono"
                  />
                  <input
                    type="number"
                    step="0.05"
                    min={0}
                    placeholder="Run m/unit"
                    aria-label="Run minutes per unit"
                    value={newOpForm.runTimeMinutesPerUnit}
                    onChange={(e) =>
                      setNewOpForm({
                        ...newOpForm,
                        runTimeMinutesPerUnit: Number(e.target.value),
                      })
                    }
                    className="w-1/2 rounded border border-slate-300 bg-white px-2 py-1.5 font-mono"
                  />
                </div>
                <select
                  aria-label="Primary machine"
                  value={newOpForm.primaryMachineId}
                  onChange={(e) =>
                    setNewOpForm({ ...newOpForm, primaryMachineId: e.target.value })
                  }
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {workspace.machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      Primary: {m.machineCode}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Alternate machine"
                  value={newOpForm.alternateMachineId}
                  onChange={(e) =>
                    setNewOpForm({ ...newOpForm, alternateMachineId: e.target.value })
                  }
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">No Alternate Machine</option>
                  {workspace.machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      Alternate: {m.machineCode}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-md bg-[#1E3A5F] px-3 py-1.5 font-medium text-white hover:bg-[#152B47]"
                >
                  Add Operation
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: MATERIALS */}
      {tab === 'MATERIALS' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[#172033]">
              Raw Materials Inventory ({workspace.materials.length})
            </h2>
            {can('MANAGE_RESOURCES') && (
              <button
                type="button"
                onClick={() => setMaterialModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#152B47]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Material</span>
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-[#F8FAFC] text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Material Code</th>
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium text-right">Current Stock</th>
                  <th className="px-4 py-2.5 font-medium text-right">Min. Threshold</th>
                  <th className="px-4 py-2.5 font-medium">Stock Status</th>
                  {can('MANAGE_RESOURCES') && (
                    <th className="px-4 py-2.5 font-medium text-right">Quick Replenish</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workspace.materials.map((mat) => {
                  const low = mat.currentStock < mat.minimumStock;
                  return (
                    <tr key={mat.id}>
                      <td className="px-4 py-3 font-mono font-semibold text-[#172033]">
                        {mat.materialCode}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{mat.materialName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#172033]">
                        {mat.currentStock.toLocaleString()} {mat.unitOfMeasure}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                        {mat.minimumStock.toLocaleString()} {mat.unitOfMeasure}
                      </td>
                      <td className="px-4 py-3 font-medium">
                        <span className={low ? 'text-[#B45309]' : 'text-[#15803D]'}>
                          {low ? 'Below Minimum' : 'Adequate'}
                        </span>
                      </td>
                      {can('MANAGE_RESOURCES') && (
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              updateMaterial(mat.id, { currentStock: mat.currentStock + 250 })
                            }
                            className="text-[#1E3A5F] font-medium hover:underline"
                          >
                            +250 {mat.unitOfMeasure}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Machine Modal */}
      {machineModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-[#172033]">
                {editingMachine ? `Edit ${editingMachine.machineCode}` : 'Add Production Machine'}
              </h2>
              <button
                type="button"
                onClick={() => setMachineModalOpen(false)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveMachine} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Machine Code</label>
                  <input
                    type="text"
                    required
                    value={machineForm.machineCode}
                    onChange={(e) =>
                      setMachineForm({ ...machineForm, machineCode: e.target.value })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Machine Type</label>
                  <input
                    type="text"
                    required
                    value={machineForm.machineType}
                    onChange={(e) =>
                      setMachineForm({ ...machineForm, machineType: e.target.value })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Machine Name</label>
                <input
                  type="text"
                  required
                  value={machineForm.machineName}
                  onChange={(e) =>
                    setMachineForm({ ...machineForm, machineName: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Capabilities (comma-separated)
                </label>
                <input
                  type="text"
                  required
                  value={machineForm.capabilitiesText}
                  onChange={(e) =>
                    setMachineForm({ ...machineForm, capabilitiesText: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Hourly Cost ({workspace.factory.currency})
                  </label>
                  <input
                    type="number"
                    value={machineForm.hourlyOperatingCost}
                    onChange={(e) =>
                      setMachineForm({ ...machineForm, hourlyOperatingCost: e.target.value })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Overtime Rate ({workspace.factory.currency}/hr)
                  </label>
                  <input
                    type="number"
                    value={machineForm.overtimeCostPerHour}
                    onChange={(e) =>
                      setMachineForm({ ...machineForm, overtimeCostPerHour: e.target.value })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
              </div>
              <div>
                <p className="font-medium text-slate-700 mb-1">Assigned Operating Shifts</p>
                <div className="space-y-1">
                  {workspace.shifts.map((s) => {
                    const checked = machineForm.shiftIds.includes(s.id);
                    return (
                      <label key={s.id} className="flex items-center gap-2 text-slate-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...machineForm.shiftIds, s.id]
                              : machineForm.shiftIds.filter((id) => id !== s.id);
                            setMachineForm({ ...machineForm, shiftIds: next });
                          }}
                        />
                        <span>{s.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMachineModalOpen(false)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#1E3A5F] px-4 py-1.5 font-medium text-white hover:bg-[#152B47]"
                >
                  Save Machine
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Shift Modal */}
      {shiftModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-[#172033]">Add Production Shift</h2>
              <button
                type="button"
                onClick={() => setShiftModalOpen(false)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAddShift} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Shift Name</label>
                <input
                  type="text"
                  required
                  value={shiftForm.name}
                  onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div>
                <p className="font-medium text-slate-700 mb-1">Working Days</p>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAY_NAMES.map((day, idx) => {
                    const active = shiftForm.weekdays.includes(idx);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => {
                          const next = active
                            ? shiftForm.weekdays.filter((d) => d !== idx)
                            : [...shiftForm.weekdays, idx].sort();
                          setShiftForm({ ...shiftForm, weekdays: next });
                        }}
                        className={`rounded border px-2 py-1 text-xs ${
                          active
                            ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                            : 'border-slate-300 bg-white text-slate-700'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Start Hour (0-23)</label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={shiftForm.startHour}
                    onChange={(e) =>
                      setShiftForm({ ...shiftForm, startHour: Number(e.target.value) })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    End Hour (0-23, ≤ start = overnight)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={shiftForm.endHour}
                    onChange={(e) =>
                      setShiftForm({ ...shiftForm, endHour: Number(e.target.value) })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShiftModalOpen(false)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#1E3A5F] px-4 py-1.5 font-medium text-white"
                >
                  Create Shift
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Product Modal */}
      {productModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-[#172033]">Add Product</h2>
            <form onSubmit={handleAddProduct} className="mt-4 space-y-3 text-xs">
              <input
                type="text"
                required
                placeholder="SKU (e.g. GBOX-005)"
                value={productForm.sku}
                onChange={(e) => setProductForm({ ...productForm, sku: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
              />
              <input
                type="text"
                required
                placeholder="Product Name"
                value={productForm.name}
                onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
              />
              <textarea
                rows={2}
                placeholder="Engineering description"
                value={productForm.description}
                onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#1E3A5F] px-4 py-1.5 font-medium text-white"
                >
                  Create Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Material Modal */}
      {materialModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-[#172033]">Add Raw Material</h2>
            <form onSubmit={handleAddMaterial} className="mt-4 space-y-3 text-xs">
              <input
                type="text"
                required
                placeholder="Material Code (e.g. MAT-CRCA-2MM)"
                value={materialForm.materialCode}
                onChange={(e) =>
                  setMaterialForm({ ...materialForm, materialCode: e.target.value })
                }
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
              />
              <input
                type="text"
                required
                placeholder="Material Name"
                value={materialForm.materialName}
                onChange={(e) =>
                  setMaterialForm({ ...materialForm, materialName: e.target.value })
                }
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  placeholder="Current Stock"
                  value={materialForm.currentStock}
                  onChange={(e) =>
                    setMaterialForm({ ...materialForm, currentStock: Number(e.target.value) })
                  }
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                />
                <input
                  type="number"
                  placeholder="Minimum Stock"
                  value={materialForm.minimumStock}
                  onChange={(e) =>
                    setMaterialForm({ ...materialForm, minimumStock: Number(e.target.value) })
                  }
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMaterialModalOpen(false)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#1E3A5F] px-4 py-1.5 font-medium text-white"
                >
                  Add Material
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
