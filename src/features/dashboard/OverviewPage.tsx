import React from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatInTimezone } from '../../lib/scheduler/calendar';
import { PRIORITY_LABELS } from '../../types/domain';
import { AiExplanationPanel } from '../../components/AiExplanationPanel';

export const OverviewPage: React.FC = () => {
  const {
    workspace,
    baselineSchedule,
    navigate,
    regenerateSchedule,
    can,
    setSelectedScenarioId,
  } = useWorkspace();

  const { metrics, orderFeasibilities, operations, insights } = baselineSchedule;
  const tz = workspace.factory.timezone;

  const atRiskOrLateOrders = orderFeasibilities
    .filter((f) => f.feasibilityStatus !== 'ON_TIME')
    .sort((a, b) => b.hoursLate - a.hoursLate || (a.slackHours ?? -999) - (b.slackHours ?? -999));

  const upcomingOps = operations
    .filter((op) => op.status === 'PLANNED' && op.startAt)
    .sort((a, b) => Date.parse(a.startAt!) - Date.parse(b.startAt!))
    .slice(0, 7);

  const downOrMaintCount = workspace.machines.filter(
    (m) => m.status === 'DOWN' || m.status === 'MAINTENANCE',
  ).length;

  const operationalStatus =
    downOrMaintCount > 0
      ? 'Degraded Capacity'
      : metrics.lateOrders > 0 || metrics.noCapacityOrders > 0
        ? 'Delivery Risk Detected'
        : 'Nominal Operations';

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            {workspace.factory.name}
          </h1>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {workspace.factory.address} · 7-Day Window ({formatInTimezone(metrics.windowStartAt, tz, { day: '2-digit', month: 'short' })} – {formatInTimezone(metrics.windowEndAt, tz, { day: '2-digit', month: 'short' })}) · Last calculated {formatInTimezone(baselineSchedule.generatedAt, tz)} · Status:{' '}
            <span
              className={`font-semibold ${
                operationalStatus === 'Nominal Operations'
                  ? 'text-[#15803D]'
                  : operationalStatus === 'Degraded Capacity'
                    ? 'text-[#B91C1C]'
                    : 'text-[#B45309]'
              }`}
            >
              {operationalStatus}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {can('RUN_SCHEDULER') && (
            <button
              type="button"
              onClick={regenerateSchedule}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-[#172033] hover:bg-slate-50 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5 text-slate-500" />
              <span>Recalculate Plan</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/promisedate')}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#152B47] whitespace-nowrap"
          >
            <span>Evaluate New Order</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 6 Core KPI Cards */}
      <section aria-label="Key production metrics" className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          label="Active Orders"
          value={String(metrics.totalOrders)}
          sub={`${metrics.scheduledOrders} scheduled`}
        />
        <KpiCard
          label="On-Time Orders"
          value={String(metrics.onTimeOrders)}
          sub={
            metrics.totalOrders > 0
              ? `${Math.round((metrics.onTimeOrders / metrics.totalOrders) * 100)}% of active`
              : 'No active orders'
          }
          tone="good"
        />
        <KpiCard
          label="At-Risk Orders"
          value={String(metrics.atRiskOrders)}
          sub={`Within ${workspace.factory.riskBufferHours}h buffer`}
          tone={metrics.atRiskOrders > 0 ? 'warn' : 'neutral'}
        />
        <KpiCard
          label="Delayed / Unsched."
          value={String(metrics.lateOrders + metrics.noCapacityOrders)}
          sub={`${metrics.totalWeightedTardiness.toFixed(1)} wt. tardiness`}
          tone={metrics.lateOrders + metrics.noCapacityOrders > 0 ? 'bad' : 'neutral'}
        />
        <KpiCard
          label="Machine Utilization"
          value={`${metrics.overallMachineUtilizationPercent}%`}
          sub={`${metrics.totalAvailableMachineHours}h avail (7d)`}
        />
        <KpiCard
          label="Scheduled Hours"
          value={`${metrics.totalPlannedProductionHours}h`}
          sub={`${metrics.totalWaitingHours}h queue wait`}
        />
      </section>

      {/* Primary Two-Column Analytical Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Production Overview & Bottleneck Detection (2 cols) */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-[#172033]">
                Machine Capacity & Bottleneck Detection
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                7-day scheduled production (including setup time) vs. net shift availability
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/production')}
              className="text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap"
            >
              Open Gantt Chart
            </button>
          </div>

          <div className="mt-4 space-y-3.5">
            {metrics.machineMetrics.map((m) => (
              <div key={m.machineId} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-semibold text-[#172033] whitespace-nowrap">
                      {m.machineCode}
                    </span>
                    <span className="truncate text-slate-600">{m.machineName}</span>
                    {m.isBottleneck && (
                      <span className="text-[#B45309] font-medium whitespace-nowrap">
                        · Bottleneck
                      </span>
                    )}
                  </div>
                  <div className="font-mono tabular-nums text-slate-700 whitespace-nowrap pl-2">
                    {(m.occupiedMinutes / 60).toFixed(1)}h / {(m.availableMinutes / 60).toFixed(1)}h ·{' '}
                    <span className="font-semibold">{m.utilizationPercent}%</span>
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-sm bg-slate-100">
                  <div
                    className={`h-full ${
                      m.utilizationPercent >= 80
                        ? 'bg-[#B45309]'
                        : m.isBottleneck
                          ? 'bg-[#1E3A5F]'
                          : 'bg-[#475569]'
                    }`}
                    style={{ width: `${Math.min(100, m.utilizationPercent)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Recommended Actions (Dynamically Computed) */}
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-[#172033]">Recommended Actions</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Derived directly from current finite-capacity calculations
            </p>
          </div>
          <div className="mt-3 divide-y divide-slate-100">
            {insights.length === 0 ? (
              <p className="py-6 text-xs text-slate-500">
                All active orders are projected on time with healthy machine capacity buffers.
              </p>
            ) : (
              insights.map((ins) => (
                <div key={ins.id} className="py-3 first:pt-1">
                  <p
                    className={`text-xs font-semibold ${
                      ins.severity === 'CRITICAL'
                        ? 'text-[#B91C1C]'
                        : ins.severity === 'WARNING'
                          ? 'text-[#B45309]'
                          : 'text-[#1E3A5F]'
                    }`}
                  >
                    {ins.category.replace('_', ' ')}
                    {ins.relatedMachineCode ? ` · ${ins.relatedMachineCode}` : ''}
                    {ins.relatedOrderNumber ? ` · ${ins.relatedOrderNumber}` : ''}
                  </p>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">{ins.message}</p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Second Row: Delivery Risk + Machine Health + Recent Disruptions */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Delivery Risk Watchlist */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-[#172033]">
                Delivery Risk Watchlist
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Orders projected late, unschedulable, or inside the {workspace.factory.riskBufferHours}h risk buffer
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/orders')}
              className="text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap"
            >
              View All Orders
            </button>
          </div>

          {atRiskOrLateOrders.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No orders are currently at risk or delayed under the active baseline schedule.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Order</th>
                    <th className="py-2 pr-3 font-medium">Customer</th>
                    <th className="py-2 pr-3 font-medium">Priority</th>
                    <th className="py-2 pr-3 font-medium">Due Date</th>
                    <th className="py-2 pr-3 font-medium">Projected</th>
                    <th className="py-2 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {atRiskOrLateOrders.map((f) => (
                    <tr key={f.orderId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 font-mono font-medium text-[#172033]">
                        {f.orderNumber}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">{f.customerName}</td>
                      <td className="py-2.5 pr-3 text-slate-600">
                        P{f.priority} · {PRIORITY_LABELS[f.priority]}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-600">
                        {formatInTimezone(f.requestedDueAt, tz)}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-[#172033]">
                        {formatInTimezone(f.plannedCompletionAt, tz)}
                      </td>
                      <td className="py-2.5 text-right font-medium whitespace-nowrap">
                        <span
                          className={
                            f.feasibilityStatus === 'LATE' || f.feasibilityStatus === 'NO_CAPACITY'
                              ? 'text-[#B91C1C]'
                              : 'text-[#B45309]'
                          }
                        >
                          {f.feasibilityStatus === 'LATE'
                            ? `Late (+${f.hoursLate.toFixed(1)}h)`
                            : f.feasibilityStatus === 'NO_CAPACITY'
                              ? 'No Capacity'
                              : `At Risk (${f.slackHours?.toFixed(1)}h slack)`}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Machine Health & Recent Scenarios */}
        <div className="space-y-6">
          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-[#172033]">Machine Health</h2>
              <button
                type="button"
                onClick={() => navigate('/factory')}
                className="text-xs font-medium text-[#1E3A5F] hover:underline"
              >
                Resources
              </button>
            </div>
            <div className="mt-3 divide-y divide-slate-100">
              {workspace.machines.map((m) => (
                <div key={m.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="font-mono font-medium text-[#172033]">{m.machineCode}</span>
                    <span className="ml-2 text-slate-500">{m.machineType}</span>
                  </div>
                  <span
                    className={`font-medium ${
                      m.status === 'DOWN'
                        ? 'text-[#B91C1C]'
                        : m.status === 'MAINTENANCE'
                          ? 'text-[#B45309]'
                          : m.status === 'INACTIVE'
                            ? 'text-slate-400'
                            : 'text-[#15803D]'
                    }`}
                  >
                    {m.status}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-[#172033]">Recent Disruption Scenarios</h2>
              <button
                type="button"
                onClick={() => navigate('/disruptionos')}
                className="text-xs font-medium text-[#1E3A5F] hover:underline"
              >
                Simulate
              </button>
            </div>
            <div className="mt-3 divide-y divide-slate-100">
              {workspace.scenarios.length === 0 ? (
                <p className="py-4 text-xs text-slate-500">
                  No disruption simulations recorded yet.
                </p>
              ) : (
                workspace.scenarios.slice(0, 3).map((scen) => (
                  <div key={scen.id} className="py-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedScenarioId(scen.id);
                        navigate('/scenarios');
                      }}
                      className="text-left group w-full"
                    >
                      <p className="text-xs font-semibold text-[#172033] group-hover:text-[#1E3A5F]">
                        {scen.scenarioName}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {scen.primaryDisruptionType.replace('_', ' ')} · Rec:{' '}
                        {scen.recommendedStrategy.replace('_', ' ')} · {scen.status}
                      </p>
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Upcoming Production Queue */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">Upcoming Scheduled Operations</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Next allocated shop-floor operations ordered by scheduled start time ({tz})
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/production')}
            className="text-xs font-medium text-[#1E3A5F] hover:underline"
          >
            Full Schedule
          </button>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-medium">Start ({tz})</th>
                <th className="py-2 pr-3 font-medium">End</th>
                <th className="py-2 pr-3 font-medium">Machine</th>
                <th className="py-2 pr-3 font-medium">Order</th>
                <th className="py-2 pr-3 font-medium">Operation</th>
                <th className="py-2 text-right font-medium">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {upcomingOps.map((op) => (
                <tr key={op.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-[#172033]">
                    {formatInTimezone(op.startAt, tz)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-600">
                    {formatInTimezone(op.endAt, tz)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono font-medium text-[#172033]">
                    {op.machineCode}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-700">{op.orderNumber}</td>
                  <td className="py-2.5 pr-3 text-slate-700">
                    {op.sequenceNumber}. {op.operationName}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {op.totalDurationMinutes}m
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Optional Grounded AI Explainer */}
      <AiExplanationPanel
        contextType="SCHEDULE_SUMMARY"
        buttonLabel="Summarize Factory Status"
        structuredData={{
          factoryName: workspace.factory.name,
          metrics: {
            activeOrders: metrics.totalOrders,
            onTimeOrders: metrics.onTimeOrders,
            atRiskOrders: metrics.atRiskOrders,
            lateOrders: metrics.lateOrders,
            utilizationPercent: metrics.overallMachineUtilizationPercent,
            weightedTardiness: metrics.totalWeightedTardiness,
          },
          bottlenecks: metrics.bottleneckMachines.map((b) => ({
            machineCode: b.machineCode,
            utilizationPercent: b.utilizationPercent,
          })),
          insights: insights.map((i) => i.message),
        }}
      />
    </div>
  );
};

const KpiCard: React.FC<{
  label: string;
  value: string;
  sub: string;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
}> = ({ label, value, sub, tone = 'neutral' }) => {
  const valueColor =
    tone === 'good'
      ? 'text-[#15803D]'
      : tone === 'warn'
        ? 'text-[#B45309]'
        : tone === 'bad'
          ? 'text-[#B91C1C]'
          : 'text-[#172033]';
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${valueColor}`}>
        {value}
      </p>
      <p className="mt-1 text-xs text-slate-500 tabular-nums">{sub}</p>
    </div>
  );
};
