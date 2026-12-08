import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ShieldAlert } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { PRIORITY_LABELS, type OrderPriority } from '../../types/domain';

export const AnalyticsPage: React.FC = () => {
  const { workspace, baselineSchedule, navigate } = useWorkspace();

  const metrics = baselineSchedule.metrics;

  const onTimeRate = useMemo(() => {
    if (metrics.totalOrders === 0) return 0;
    return Math.round((metrics.onTimeOrders / metrics.totalOrders) * 100);
  }, [metrics.onTimeOrders, metrics.totalOrders]);

  const avgLeadTimeHours = useMemo(() => {
    const valid = baselineSchedule.orderFeasibilities.filter(
      (f) => f.earliestStartAt && f.plannedCompletionAt,
    );
    if (valid.length === 0) return 0;
    const totalHrs = valid.reduce((acc, f) => {
      const start = Date.parse(f.earliestStartAt!);
      const end = Date.parse(f.plannedCompletionAt!);
      return acc + Math.max(0, (end - start) / 3_600_000);
    }, 0);
    return Number((totalHrs / valid.length).toFixed(1));
  }, [baselineSchedule.orderFeasibilities]);

  const machineChartData = useMemo(
    () =>
      metrics.machineMetrics.map((m) => ({
        machine: m.machineCode,
        utilization: Number(m.utilizationPercent.toFixed(1)),
        occupiedHours: Number((m.occupiedMinutes / 60).toFixed(1)),
        availableHours: Number((m.availableMinutes / 60).toFixed(1)),
        downtimeHours: Number((m.downtimeMinutes / 60).toFixed(1)),
        isBottleneck: m.isBottleneck,
      })),
    [metrics.machineMetrics],
  );

  const deliveryRiskData = useMemo(
    () => [
      { status: 'On Time', count: metrics.onTimeOrders, fill: '#15803D' },
      { status: 'At Risk', count: metrics.atRiskOrders, fill: '#B45309' },
      { status: 'Late', count: metrics.lateOrders, fill: '#B91C1C' },
      { status: 'No Capacity', count: metrics.noCapacityOrders, fill: '#475569' },
    ],
    [metrics],
  );

  const priorityDistributionData = useMemo(() => {
    const priorities: OrderPriority[] = [1, 2, 3, 4, 5];
    return priorities.map((p) => {
      const matching = baselineSchedule.orderFeasibilities.filter((o) => o.priority === p);
      return {
        priority: `P${p} ${PRIORITY_LABELS[p]}`,
        onTime: matching.filter((o) => o.feasibilityStatus === 'ON_TIME').length,
        atRiskOrLate: matching.filter((o) => o.feasibilityStatus !== 'ON_TIME').length,
      };
    });
  }, [baselineSchedule.orderFeasibilities]);

  const customerSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        customer: string;
        orders: number;
        totalUnits: number;
        onTime: number;
        atRisk: number;
        late: number;
        totalHoursLate: number;
      }
    >();
    for (const f of baselineSchedule.orderFeasibilities) {
      const curr = map.get(f.customerName) ?? {
        customer: f.customerName,
        orders: 0,
        totalUnits: 0,
        onTime: 0,
        atRisk: 0,
        late: 0,
        totalHoursLate: 0,
      };
      curr.orders += 1;
      curr.totalUnits += f.quantity;
      if (f.feasibilityStatus === 'ON_TIME') curr.onTime += 1;
      else if (f.feasibilityStatus === 'AT_RISK') curr.atRisk += 1;
      else curr.late += 1;
      curr.totalHoursLate += f.hoursLate;
      map.set(f.customerName, curr);
    }
    return Array.from(map.values()).sort((a, b) => b.orders - a.orders);
  }, [baselineSchedule.orderFeasibilities]);

  const scenarioAnalytics = useMemo(() => {
    return workspace.scenarios.map((scen) => {
      const disrupted = scen.candidates.find((c) => c.strategy === 'DISRUPTED');
      const recommended = scen.candidates.find((c) => c.strategy === scen.recommendedStrategy);
      const disruptedTardiness = disrupted?.schedule.metrics.totalWeightedTardiness ?? 0;
      const recoveredTardiness = recommended?.schedule.metrics.totalWeightedTardiness ?? 0;
      const savedTardiness = Math.max(0, Number((disruptedTardiness - recoveredTardiness).toFixed(1)));
      return {
        id: scen.id,
        name: scen.scenarioName.length > 26 ? `${scen.scenarioName.slice(0, 26)}…` : scen.scenarioName,
        fullName: scen.scenarioName,
        status: scen.status,
        recommendedStrategy: recommended?.label ?? scen.recommendedStrategy,
        disruptedTardiness: Number(disruptedTardiness.toFixed(1)),
        recoveredTardiness: Number(recoveredTardiness.toFixed(1)),
        savedTardiness,
        overtimeHours: Number((recommended?.schedule.metrics.totalOvertimeHours ?? 0).toFixed(1)),
      };
    });
  }, [workspace.scenarios]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
          Manufacturing & Recovery Analytics
        </h1>
        <p className="mt-0.5 text-xs text-slate-600">
          Computed live from finite-capacity baseline allocations ({workspace.factory.planningHorizonDays}-day
          horizon, setup time included) and saved DisruptionOS scenarios.
        </p>
      </div>

      {/* Top Production KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">On-Time Delivery Rate</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-[#172033] tabular-nums">
            {onTimeRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.onTimeOrders} of {metrics.totalOrders} active orders on time
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Overall Machine Utilization</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-[#172033] tabular-nums">
            {metrics.overallMachineUtilizationPercent.toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.totalPlannedProductionHours.toFixed(1)}h occupied /{' '}
            {metrics.totalAvailableMachineHours.toFixed(1)}h available
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Average Order Lead Time</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-[#172033] tabular-nums">
            {avgLeadTimeHours}h
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Makespan: {metrics.makespanHours.toFixed(1)}h across horizon
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Queue Waiting vs Production</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-[#172033] tabular-nums">
            {metrics.totalWaitingHours.toFixed(1)}h
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Wait time vs {metrics.totalPlannedProductionHours.toFixed(1)}h production
          </p>
        </div>
      </div>

      {/* Primary Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Machine Utilization Chart */}
        <section className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#172033]">
                Machine Capacity Utilization (%)
              </h2>
              <p className="text-xs text-slate-500">
                Occupied hours (setup + run) divided by net shift capacity minus maintenance.
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500 whitespace-nowrap">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#1E3A5F]" /> Normal
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#B45309]" /> Bottleneck
              </span>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={machineChartData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="machine"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  unit="%"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="utilization" name="Utilization (%)" radius={[3, 3, 0, 0]} maxBarSize={44}>
                  {machineChartData.map((entry) => (
                    <Cell
                      key={entry.machine}
                      fill={entry.isBottleneck ? '#B45309' : '#1E3A5F'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Delivery Feasibility Distribution */}
        <section className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-5">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-[#172033]">
              Order Delivery Risk Distribution
            </h2>
            <p className="text-xs text-slate-500">
              Active orders categorized against requested due dates and {workspace.factory.riskBufferHours}h risk buffer.
            </p>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deliveryRiskData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="status"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Orders" radius={[3, 3, 0, 0]} maxBarSize={44}>
                  {deliveryRiskData.map((entry) => (
                    <Cell key={entry.status} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Second Row: Priority Mix & Customer Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-5">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-[#172033]">Orders by Priority Tier</h2>
            <p className="text-xs text-slate-500">
              On-time vs at-risk/late distribution across P1–P5 dispatch priorities.
            </p>
          </div>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={priorityDistributionData}
                margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="priority"
                  tick={{ fontSize: 10, fill: '#475569' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="onTime" name="On Time" stackId="a" fill="#1E3A5F" maxBarSize={36} />
                <Bar
                  dataKey="atRiskOrLate"
                  name="At Risk / Late"
                  stackId="a"
                  fill="#B45309"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={36}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden lg:col-span-7">
          <div className="border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-[#172033]">Delivery Reliability by Customer</h2>
            <p className="text-xs text-slate-500">
              Aggregated active workload and lateness exposure per customer account.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-[#F8FAFC] text-slate-500">
                  <th className="px-4 py-2 font-medium">Customer</th>
                  <th className="px-3 py-2 font-medium text-right">Orders</th>
                  <th className="px-3 py-2 font-medium text-right">Units</th>
                  <th className="px-3 py-2 font-medium text-right">On-Time</th>
                  <th className="px-3 py-2 font-medium text-right">At-Risk</th>
                  <th className="px-3 py-2 font-medium text-right">Late</th>
                  <th className="px-4 py-2 font-medium text-right">Total Hours Late</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customerSummary.map((row) => (
                  <tr key={row.customer} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-[#172033]">{row.customer}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {row.orders}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {row.totalUnits}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#15803D]">
                      {row.onTime}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#B45309]">
                      {row.atRisk}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#B91C1C]">
                      {row.late}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#172033]">
                      {row.totalHoursLate.toFixed(1)}h
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* DisruptionOS Recovery Analytics */}
      <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">
              DisruptionOS Recovery Effectiveness
            </h2>
            <p className="text-xs text-slate-500">
              Compares unmitigated weighted tardiness vs recommended recovery outcome across saved
              scenarios.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/disruptionos')}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Simulate Disruption
          </button>
        </div>

        {scenarioAnalytics.length === 0 ? (
          <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-6 text-center text-xs text-slate-500">
            <ShieldAlert className="mx-auto h-5 w-5 text-slate-400 mb-2" />
            No saved disruption scenarios yet. Run a DisruptionOS simulation to measure recovery
            impact.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="h-56 lg:col-span-6">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={scenarioAnalytics}
                  margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    unit="h"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      borderRadius: '6px',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="disruptedTardiness"
                    name="Unmitigated Weighted Tardiness (h)"
                    fill="#B91C1C"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    dataKey="recoveredTardiness"
                    name="Recommended Recovery Tardiness (h)"
                    fill="#1E3A5F"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="overflow-x-auto lg:col-span-6">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#F8FAFC] text-slate-500">
                    <th className="px-3 py-2 font-medium">Scenario</th>
                    <th className="px-3 py-2 font-medium">Recommended Plan</th>
                    <th className="px-3 py-2 font-medium text-right">Recovered</th>
                    <th className="px-3 py-2 font-medium text-right">OT Used</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scenarioAnalytics.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-2.5 font-medium text-[#172033]">{s.fullName}</td>
                      <td className="px-3 py-2.5 text-slate-600">{s.recommendedStrategy}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#15803D]">
                        -{s.savedTardiness}h
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {s.overtimeHours}h
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
