import React from 'react';
import { RefreshCw } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { ProductionGantt } from './ProductionGantt';

export const ProductionPlanningPage: React.FC = () => {
  const {
    workspace,
    baselineSchedule,
    anchorTimeMs,
    regenerateSchedule,
    updateOperationStatus,
    can,
  } = useWorkspace();

  const { metrics, operations } = baselineSchedule;
  const unscheduledOps = operations.filter(
    (op) => op.status === 'UNSCHEDULED' || op.status === 'BLOCKED',
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            Production Planning & Finite-Capacity Schedule
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            {baselineSchedule.algorithmNote}
          </p>
        </div>
        {can('RUN_SCHEDULER') && (
          <button
            type="button"
            onClick={regenerateSchedule}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#152B47] whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Regenerate Schedule</span>
          </button>
        )}
      </div>

      {/* Planning Metrics Strip */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-5 text-xs">
        <MetricBox
          label="Scheduled / Unsched."
          value={`${metrics.scheduledOrders} / ${metrics.unscheduledOrders}`}
          sub={`${metrics.lateOrders} late · ${metrics.atRiskOrders} at risk`}
        />
        <MetricBox
          label="Planned Production"
          value={`${metrics.totalPlannedProductionHours}h`}
          sub="Includes setup + run time"
        />
        <MetricBox
          label="Available Capacity (7d)"
          value={`${metrics.totalAvailableMachineHours}h`}
          sub={`${metrics.overallMachineUtilizationPercent}% utilization`}
        />
        <MetricBox
          label="Production Makespan"
          value={`${metrics.makespanHours}h`}
          sub={`${metrics.totalWaitingHours}h total queue wait`}
        />
        <MetricBox
          label="Schedule Integrity"
          value={baselineSchedule.invariantsValid ? 'Valid' : 'Violation'}
          sub={`${metrics.completedOperations} completed ops locked`}
        />
      </div>

      {/* Interactive Gantt Chart */}
      <ProductionGantt
        title="Master Baseline Schedule — Machine Timeline"
        machines={workspace.machines}
        orders={workspace.orders}
        operations={baselineSchedule.operations}
        maintenanceWindows={workspace.maintenanceWindows}
        anchorTimeMs={anchorTimeMs}
        timezone={workspace.factory.timezone}
        onUpdateOperationStatus={updateOperationStatus}
        canUpdateShopFloor={can('UPDATE_SHOPFLOOR_OP') || can('RUN_SCHEDULER')}
      />

      {/* Machine Utilization & Bottleneck Breakdown */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-[#172033]">
            Machine Utilization & Cost Breakdown (7-Day Evaluation Window)
          </h2>
          <p className="text-xs text-slate-500">
            Utilization = (Occupied Scheduled Time including Setup / Net Available Shift Working Time) × 100
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-[#F8FAFC] text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-medium">Machine</th>
                <th className="px-4 py-2.5 font-medium text-right">Ops</th>
                <th className="px-4 py-2.5 font-medium text-right">Occupied (h)</th>
                <th className="px-4 py-2.5 font-medium text-right">Available (h)</th>
                <th className="px-4 py-2.5 font-medium text-right">Downtime (h)</th>
                <th className="px-4 py-2.5 font-medium text-right">Utilization</th>
                <th className="px-4 py-2.5 font-medium text-right">
                  Est. Cost ({workspace.factory.currency})
                </th>
                <th className="px-4 py-2.5 font-medium">Bottleneck Flag</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {metrics.machineMetrics.map((m) => (
                <tr key={m.machineId} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-sans">
                    <span className="font-mono font-semibold text-[#172033]">{m.machineCode}</span>{' '}
                    <span className="text-slate-500">{m.machineName}</span>
                  </td>
                  <td className="px-4 py-2.5 text-right text-slate-700">
                    {m.scheduledOperationCount}
                  </td>
                  <td className="px-4 py-2.5 text-right text-[#172033]">
                    {(m.occupiedMinutes / 60).toFixed(1)}
                  </td>
                  <td className="px-4 py-2.5 text-right text-slate-600">
                    {(m.availableMinutes / 60).toFixed(1)}
                  </td>
                  <td className="px-4 py-2.5 text-right text-slate-600">
                    {(m.downtimeMinutes / 60).toFixed(1)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-[#172033]">
                    {m.utilizationPercent}%
                  </td>
                  <td className="px-4 py-2.5 text-right text-slate-700">
                    {m.estimatedOperatingCost !== null
                      ? m.estimatedOperatingCost.toLocaleString('en-IN')
                      : 'Rate missing'}
                  </td>
                  <td className="px-4 py-2.5 font-sans">
                    {m.isBottleneck ? (
                      <span className="font-medium text-[#B45309]">Primary Bottleneck</span>
                    ) : (
                      <span className="text-slate-500">Balanced</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Unscheduled / Blocked Operations Audit */}
      {unscheduledOps.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-[#B91C1C]">
            Unscheduled & Blocked Operations ({unscheduledOps.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Every unscheduled operation includes its exact capacity, compatibility, or material constraint.
          </p>
          <div className="mt-3 divide-y divide-slate-100 text-xs">
            {unscheduledOps.map((op) => (
              <div key={op.id} className="py-2.5">
                <p className="font-medium text-[#172033]">
                  <span className="font-mono">{op.orderNumber}</span> · Op {op.sequenceNumber}:{' '}
                  {op.operationName} ({op.totalDurationMinutes}m) —{' '}
                  <span className="text-[#B91C1C]">{op.status}</span>
                </p>
                <p className="mt-0.5 text-slate-600">{op.blockingReason}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

const MetricBox: React.FC<{ label: string; value: string; sub: string }> = ({
  label,
  value,
  sub,
}) => (
  <div className="rounded-lg border border-slate-200 bg-white p-3.5">
    <p className="text-slate-500 font-medium">{label}</p>
    <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-[#172033]">{value}</p>
    <p className="mt-0.5 text-slate-500">{sub}</p>
  </div>
);
