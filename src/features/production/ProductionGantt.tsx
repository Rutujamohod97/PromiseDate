import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { formatInTimezone } from '../../lib/scheduler/calendar';
import {
  PRIORITY_LABELS,
  type CustomerOrder,
  type Machine,
  type MaintenanceWindow,
  type OperationStatus,
  type OvertimeWindow,
  type ScheduledOperation,
} from '../../types/domain';

interface ProductionGanttProps {
  title?: string;
  machines: Machine[];
  orders: CustomerOrder[];
  operations: ScheduledOperation[];
  maintenanceWindows: MaintenanceWindow[];
  overtimeWindows?: OvertimeWindow[];
  anchorTimeMs: number;
  timezone: string;
  onUpdateOperationStatus?: (
    orderId: string,
    routeOperationId: string,
    status: OperationStatus,
  ) => void;
  canUpdateShopFloor?: boolean;
  compact?: boolean;
}

type ZoomHours = 24 | 72 | 120 | 168;

const MS_PER_HOUR = 3_600_000;

export const ProductionGantt: React.FC<ProductionGanttProps> = ({
  title = 'Production Schedule Gantt Chart',
  machines,
  orders,
  operations,
  maintenanceWindows,
  overtimeWindows = [],
  anchorTimeMs,
  timezone,
  onUpdateOperationStatus,
  canUpdateShopFloor = false,
  compact = false,
}) => {
  const [zoomHours, setZoomHours] = useState<ZoomHours>(72);
  const [dayOffset, setDayOffset] = useState(0);
  const [machineFilter, setMachineFilter] = useState<string>('ALL');
  const [orderFilter, setOrderFilter] = useState<string>('ALL');
  const [selectedOp, setSelectedOp] = useState<ScheduledOperation | null>(null);
  const [hoveredOp, setHoveredOp] = useState<ScheduledOperation | null>(null);

  const windowStartMs = anchorTimeMs + dayOffset * 24 * MS_PER_HOUR;
  const windowEndMs = windowStartMs + zoomHours * MS_PER_HOUR;
  const totalWindowMs = windowEndMs - windowStartMs;

  const orderMap = useMemo(() => new Map(orders.map((o) => [o.id, o])), [orders]);

  const visibleMachines = useMemo(() => {
    const active = machines.filter((m) => m.isActive && m.status !== 'INACTIVE');
    if (machineFilter === 'ALL') return active;
    return active.filter((m) => m.id === machineFilter);
  }, [machines, machineFilter]);

  const scheduledOps = useMemo(
    () =>
      operations.filter(
        (op) =>
          op.machineId &&
          op.startAt &&
          op.endAt &&
          op.status !== 'UNSCHEDULED' &&
          op.status !== 'BLOCKED' &&
          (orderFilter === 'ALL' || op.orderId === orderFilter),
      ),
    [operations, orderFilter],
  );

  // Build steady timeline ticks
  const ticks = useMemo(() => {
    const stepHours = zoomHours <= 24 ? 3 : zoomHours <= 72 ? 6 : 12;
    const list: Array<{ ms: number; pct: number; label: string; isDayStart: boolean }> = [];
    for (let h = 0; h < zoomHours; h += stepHours) {
      const ms = windowStartMs + h * MS_PER_HOUR;
      const pct = (h / zoomHours) * 100;
      const isDayStart = h % 24 === 0;
      const label = isDayStart
        ? formatInTimezone(new Date(ms).toISOString(), timezone, {
            day: '2-digit',
            month: 'short',
          })
        : formatInTimezone(new Date(ms).toISOString(), timezone, {
            hour: '2-digit',
            minute: '2-digit',
          });
      list.push({ ms, pct, label, isDayStart });
    }
    return list;
  }, [windowStartMs, zoomHours, timezone]);

  const nowMs = Date.now();
  const nowPct =
    nowMs >= windowStartMs && nowMs <= windowEndMs
      ? ((nowMs - windowStartMs) / totalWindowMs) * 100
      : null;

  const getBlockStyle = (op: ScheduledOperation) => {
    if (op.status === 'COMPLETED') {
      return 'bg-[#166534] text-white border-[#14532D]';
    }
    if (op.status === 'IN_PROGRESS') {
      return 'bg-[#0F766E] text-white border-[#115E59]';
    }
    const order = orderMap.get(op.orderId);
    const prio = order?.priority ?? 3;
    if (prio === 1) {
      return 'bg-[#1E3A5F] text-white border-[#101B2D]';
    }
    if (prio === 2) {
      return 'bg-[#334155] text-white border-[#1E293B]';
    }
    return 'bg-[#64748B] text-white border-[#475569]';
  };

  return (
    <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-[#172033]">{title}</h2>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {formatInTimezone(new Date(windowStartMs).toISOString(), timezone)} –{' '}
            {formatInTimezone(new Date(windowEndMs).toISOString(), timezone)} ({timezone})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!compact && (
            <>
              <select
                aria-label="Filter Gantt by machine"
                value={machineFilter}
                onChange={(e) => setMachineFilter(e.target.value)}
                className="rounded border border-slate-200 bg-white px-2 py-1 text-slate-700"
              >
                <option value="ALL">All Machines</option>
                {machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.machineCode}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter Gantt by order"
                value={orderFilter}
                onChange={(e) => setOrderFilter(e.target.value)}
                className="rounded border border-slate-200 bg-white px-2 py-1 text-slate-700"
              >
                <option value="ALL">All Orders</option>
                {orders
                  .filter((o) => o.status !== 'CANCELLED' && o.status !== 'DRAFT')
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orderNumber}
                    </option>
                  ))}
              </select>
            </>
          )}

          {/* Day shift controls */}
          <div className="flex items-center rounded border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setDayOffset((d) => Math.max(0, d - 1))}
              disabled={dayOffset === 0}
              className="px-2 py-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              -1d
            </button>
            <button
              type="button"
              onClick={() => setDayOffset(0)}
              className="border-x border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setDayOffset((d) => d + 1)}
              className="px-2 py-1 text-slate-600 hover:bg-slate-50"
            >
              +1d
            </button>
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center rounded border border-slate-200 bg-slate-50 p-0.5">
            {([24, 72, 120, 168] as ZoomHours[]).map((zh) => (
              <button
                key={zh}
                type="button"
                onClick={() => setZoomHours(zh)}
                className={`rounded px-2 py-0.5 font-mono transition-colors ${
                  zoomHours === zh
                    ? 'bg-white text-[#172033] font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-[#172033]'
                }`}
              >
                {zh === 24 ? '24h' : `${zh / 24}d`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Steady Legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-slate-100 bg-[#F8FAFC] px-4 py-2 text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#1E3A5F]" /> P1 Critical
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#334155]" /> P2 High
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#64748B]" /> P3–P5 Standard
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#166534]" /> Completed (Locked)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#FEE2E2] border border-[#DC2626]" /> Maintenance / Breakdown
        </span>
        {overtimeWindows.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#FEF3C7] border border-[#D97706]" /> Approved Overtime Window
          </span>
        )}
      </div>

      {/* Gantt Grid */}
      <div className="overflow-x-auto">
        <div className="min-w-[860px]">
          {/* Timeline Header */}
          <div className="flex border-b border-slate-200 bg-white">
            <div className="w-44 shrink-0 border-r border-slate-200 px-3 py-2 text-xs font-medium text-slate-500">
              Machine Resource
            </div>
            <div className="relative flex-1 h-8">
              {ticks.map((t) => (
                <div
                  key={t.ms}
                  style={{ left: `${t.pct}%` }}
                  className={`absolute top-0 bottom-0 border-l px-1.5 py-1.5 text-[11px] font-mono tabular-nums whitespace-nowrap ${
                    t.isDayStart
                      ? 'border-slate-300 font-semibold text-[#172033]'
                      : 'border-slate-100 text-slate-400'
                  }`}
                >
                  {t.label}
                </div>
              ))}
            </div>
          </div>

          {/* Machine Rows */}
          <div className="divide-y divide-slate-200">
            {visibleMachines.map((machine) => {
              const rowOps = scheduledOps.filter((op) => op.machineId === machine.id);
              const rowMaint = maintenanceWindows.filter((mw) => mw.machineId === machine.id);
              const rowOt = overtimeWindows.filter((ow) => ow.machineId === machine.id);

              return (
                <div key={machine.id} className="flex items-stretch">
                  <div className="w-44 shrink-0 border-r border-slate-200 bg-[#F8FAFC]/60 px-3 py-2.5">
                    <p className="font-mono text-xs font-semibold text-[#172033]">
                      {machine.machineCode}
                    </p>
                    <p className="truncate text-[11px] text-slate-500">{machine.machineName}</p>
                  </div>

                  <div className={`relative flex-1 ${compact ? 'h-12' : 'h-14'} bg-white`}>
                    {/* Subtle vertical grid lines */}
                    {ticks.map((t) => (
                      <div
                        key={t.ms}
                        style={{ left: `${t.pct}%` }}
                        className={`pointer-events-none absolute inset-y-0 border-l ${
                          t.isDayStart ? 'border-slate-200' : 'border-slate-100'
                        }`}
                      />
                    ))}

                    {/* Overtime Windows */}
                    {rowOt.map((ow) => {
                      const s = Date.parse(ow.startAt);
                      const e = Date.parse(ow.endAt);
                      if (e <= windowStartMs || s >= windowEndMs) return null;
                      const left = (Math.max(s, windowStartMs) - windowStartMs) / totalWindowMs;
                      const right = (Math.min(e, windowEndMs) - windowStartMs) / totalWindowMs;
                      return (
                        <div
                          key={ow.id}
                          title={`Overtime Window: ${formatInTimezone(ow.startAt, timezone)} – ${formatInTimezone(ow.endAt, timezone)}`}
                          style={{
                            left: `${left * 100}%`,
                            width: `${Math.max(0.4, (right - left) * 100)}%`,
                          }}
                          className="absolute inset-y-0 bg-[#FEF3C7]/60 border-x border-dashed border-[#D97706]/70"
                        />
                      );
                    })}

                    {/* Maintenance / Breakdown Downtime Bands */}
                    {rowMaint.map((mw) => {
                      const s = Date.parse(mw.startAt);
                      const e = Date.parse(mw.endAt);
                      if (e <= windowStartMs || s >= windowEndMs) return null;
                      const left = (Math.max(s, windowStartMs) - windowStartMs) / totalWindowMs;
                      const right = (Math.min(e, windowEndMs) - windowStartMs) / totalWindowMs;
                      return (
                        <div
                          key={mw.id}
                          title={`${mw.type}: ${mw.title} (${formatInTimezone(mw.startAt, timezone)} – ${formatInTimezone(mw.endAt, timezone)})`}
                          style={{
                            left: `${left * 100}%`,
                            width: `${Math.max(0.5, (right - left) * 100)}%`,
                          }}
                          className="absolute inset-y-0.5 z-10 flex items-center justify-center overflow-hidden rounded-xs border border-[#DC2626]/60 bg-[#FEE2E2]/85 px-1 text-[10px] font-medium text-[#991B1B]"
                        >
                          <span className="truncate">{mw.type === 'DOWNTIME' ? 'DOWN' : 'PM'}</span>
                        </div>
                      );
                    })}

                    {/* Current-time indicator */}
                    {nowPct !== null && (
                      <div
                        style={{ left: `${nowPct}%` }}
                        className="pointer-events-none absolute inset-y-0 z-20 border-l border-[#2563EB]"
                      />
                    )}

                    {/* Scheduled Operation Blocks */}
                    {rowOps.map((op) => {
                      const s = Date.parse(op.startAt!);
                      const e = Date.parse(op.endAt!);
                      if (e <= windowStartMs || s >= windowEndMs) return null;
                      const left = (Math.max(s, windowStartMs) - windowStartMs) / totalWindowMs;
                      const right = (Math.min(e, windowEndMs) - windowStartMs) / totalWindowMs;
                      const widthPct = Math.max(0.8, (right - left) * 100);
                      return (
                        <button
                          key={op.id}
                          type="button"
                          onClick={() => setSelectedOp(op)}
                          onMouseEnter={() => setHoveredOp(op)}
                          onMouseLeave={() => setHoveredOp(null)}
                          style={{
                            left: `${left * 100}%`,
                            width: `${widthPct}%`,
                          }}
                          aria-label={`${op.orderNumber} ${op.operationName} on ${op.machineCode}`}
                          className={`absolute top-2 bottom-2 z-10 flex flex-col justify-center overflow-hidden rounded-xs border px-1.5 text-left transition-colors ${getBlockStyle(
                            op,
                          )} ${op.usedAlternateMachine ? 'ring-1 ring-[#D97706]' : ''}`}
                        >
                          <span className="truncate font-mono text-[10px] font-semibold leading-tight">
                            {op.orderNumber.replace('ORD-26-', '#')}
                          </span>
                          {!compact && (
                            <span className="truncate text-[10px] opacity-90 leading-tight">
                              {op.operationName}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Steady Hover Inspector Footer (avoids jittery floating popups) */}
      <div className="border-t border-slate-200 bg-[#F8FAFC] px-4 py-2 text-xs text-slate-600 min-h-[34px] flex items-center justify-between gap-4">
        {hoveredOp ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
            <span className="font-semibold text-[#172033]">{hoveredOp.orderNumber}</span>
            <span className="font-sans text-slate-700">
              {hoveredOp.productName} · Op {hoveredOp.sequenceNumber}: {hoveredOp.operationName}
            </span>
            <span>
              {formatInTimezone(hoveredOp.startAt, timezone)} →{' '}
              {formatInTimezone(hoveredOp.endAt, timezone)} ({hoveredOp.totalDurationMinutes}m)
            </span>
            {hoveredOp.overtimeMinutes > 0 && (
              <span className="text-[#B45309] font-sans font-medium">
                · {hoveredOp.overtimeMinutes}m OT
              </span>
            )}
          </div>
        ) : (
          <span className="text-slate-500">
            Hover any operation block for timing details, or click to inspect and update status.
          </span>
        )}
      </div>

      {/* Operation Detail Modal */}
      {selectedOp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Operation ${selectedOp.operationCode}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-sm text-xs space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[#172033]">
                  {selectedOp.operationName}{' '}
                  <span className="font-mono text-slate-500">({selectedOp.operationCode})</span>
                </h3>
                <p className="mt-0.5 text-slate-600">
                  {selectedOp.orderNumber} · {selectedOp.productName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOp(null)}
                aria-label="Close operation details"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-3 font-mono tabular-nums">
              <div>
                <dt className="font-sans text-slate-500">Assigned Machine</dt>
                <dd className="mt-0.5 font-semibold text-[#172033]">
                  {selectedOp.machineCode ?? '—'}
                  {selectedOp.usedAlternateMachine ? ' (Alternate)' : ''}
                </dd>
              </div>
              <div>
                <dt className="font-sans text-slate-500">Order Priority</dt>
                <dd className="mt-0.5 font-sans font-medium text-[#172033]">
                  {(() => {
                    const p = orderMap.get(selectedOp.orderId)?.priority ?? 3;
                    return `P${p} · ${PRIORITY_LABELS[p]}`;
                  })()}
                </dd>
              </div>
              <div>
                <dt className="font-sans text-slate-500">Scheduled Start ({timezone})</dt>
                <dd className="mt-0.5 text-[#172033]">
                  {formatInTimezone(selectedOp.startAt, timezone)}
                </dd>
              </div>
              <div>
                <dt className="font-sans text-slate-500">Scheduled End ({timezone})</dt>
                <dd className="mt-0.5 text-[#172033]">
                  {formatInTimezone(selectedOp.endAt, timezone)}
                </dd>
              </div>
              <div>
                <dt className="font-sans text-slate-500">Setup + Run Time</dt>
                <dd className="mt-0.5 text-[#172033]">
                  {selectedOp.setupDurationMinutes}m + {selectedOp.runDurationMinutes}m ={' '}
                  {selectedOp.totalDurationMinutes}m
                </dd>
              </div>
              <div>
                <dt className="font-sans text-slate-500">Queue Wait / Overtime</dt>
                <dd className="mt-0.5 text-[#172033]">
                  {selectedOp.waitingMinutes}m wait · {selectedOp.overtimeMinutes}m OT
                </dd>
              </div>
            </dl>

            {canUpdateShopFloor && onUpdateOperationStatus && (
              <div className="border-t border-slate-100 pt-3">
                <p className="font-medium text-slate-700 mb-2">Shop-Floor Operation Status</p>
                <div className="flex flex-wrap gap-2">
                  {(['PLANNED', 'IN_PROGRESS', 'COMPLETED'] as OperationStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        onUpdateOperationStatus(
                          selectedOp.orderId,
                          selectedOp.routeOperationId,
                          st,
                        );
                        setSelectedOp({ ...selectedOp, status: st });
                      }}
                      className={`rounded-md border px-3 py-1.5 font-medium ${
                        selectedOp.status === st
                          ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
