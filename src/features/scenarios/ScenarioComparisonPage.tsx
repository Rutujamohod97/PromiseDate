import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitCompare,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatInTimezone } from '../../lib/scheduler/calendar';
import { ConfirmDialog } from '../../components/Layout';
import { AiExplanationPanel } from '../../components/AiExplanationPanel';
import { ProductionGantt } from '../production/ProductionGantt';
import {
  PRIORITY_LABELS,
  type MaintenanceWindow,
  type RecoveryCandidateResult,
  type RecoveryStrategyType,
} from '../../types/domain';

function formatCurrency(value: number | null, currency: string): string {
  if (value === null) return 'Rates incomplete';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function statusTextClass(status: string): string {
  if (status === 'ON_TIME') return 'text-[#15803D]';
  if (status === 'AT_RISK') return 'text-[#B45309]';
  if (status === 'LATE' || status === 'NO_CAPACITY') return 'text-[#B91C1C]';
  return 'text-slate-600';
}

export const ScenarioComparisonPage: React.FC = () => {
  const {
    workspace,
    anchorTimeMs,
    selectedScenarioId,
    setSelectedScenarioId,
    selectScenarioStrategy,
    applyApprovedScenario,
    can,
    navigate,
  } = useWorkspace();

  const scenario = useMemo(() => {
    if (selectedScenarioId) {
      const found = workspace.scenarios.find((s) => s.id === selectedScenarioId);
      if (found) return found;
    }
    return workspace.scenarios[0] ?? null;
  }, [workspace.scenarios, selectedScenarioId]);

  const [activeStrategy, setActiveStrategy] = useState<RecoveryStrategyType | null>(null);
  const [ganttViewMode, setGanttViewMode] = useState<'COMPARISON' | 'SELECTED_ONLY'>('COMPARISON');
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);

  const selectedStrategy: RecoveryStrategyType = useMemo(() => {
    if (!scenario) return 'ALTERNATIVE_MACHINE';
    if (
      activeStrategy &&
      scenario.candidates.some((c) => c.strategy === activeStrategy)
    ) {
      return activeStrategy;
    }
    return scenario.selectedRecoveryStrategy ?? scenario.recommendedStrategy;
  }, [scenario, activeStrategy]);

  const baselineCandidate = useMemo(
    () => scenario?.candidates.find((c) => c.strategy === 'BASELINE') ?? null,
    [scenario],
  );
  const disruptedCandidate = useMemo(
    () => scenario?.candidates.find((c) => c.strategy === 'DISRUPTED') ?? null,
    [scenario],
  );
  const selectedCandidate = useMemo(
    () =>
      scenario?.candidates.find((c) => c.strategy === selectedStrategy) ??
      scenario?.candidates[0] ??
      null,
    [scenario, selectedStrategy],
  );

  // Build combined maintenance/downtime bands for the scenario's disrupted Gantt
  const scenarioMaintenanceWindows = useMemo<MaintenanceWindow[]>(() => {
    if (!scenario) return workspace.maintenanceWindows;
    const eventWindows: MaintenanceWindow[] = scenario.events
      .filter(
        (ev) =>
          (ev.disruptionType === 'MACHINE_BREAKDOWN' ||
            ev.disruptionType === 'MACHINE_MAINTENANCE') &&
          ev.affectedMachineId,
      )
      .map((ev) => ({
        id: `sim-mw-${ev.id}`,
        factoryId: workspace.factory.id,
        machineId: ev.affectedMachineId!,
        title: ev.description,
        startAt: ev.startAt,
        endAt: ev.endAt,
        type: ev.disruptionType === 'MACHINE_MAINTENANCE' ? 'MAINTENANCE' : 'DOWNTIME',
      }));
    return [...workspace.maintenanceWindows, ...eventWindows];
  }, [scenario, workspace.maintenanceWindows, workspace.factory.id]);

  // Include urgent orders from scenario events for Gantt label lookup
  const scenarioOrders = useMemo(() => {
    if (!scenario) return workspace.orders;
    const urgent = scenario.events
      .filter((ev) => ev.disruptionType === 'URGENT_ORDER' && ev.urgentOrder)
      .map((ev) => ({
        id: `sim-urgent-${ev.id}`,
        factoryId: workspace.factory.id,
        orderNumber: ev.urgentOrder!.orderNumber,
        customerName: ev.urgentOrder!.customerName,
        productId: ev.urgentOrder!.productId,
        quantity: ev.urgentOrder!.quantity,
        orderDate: scenario.createdAt,
        requestedDueAt: ev.urgentOrder!.requestedDueAt,
        priority: ev.urgentOrder!.priority,
        status: 'CONFIRMED' as const,
        notes: 'Simulated urgent order',
        createdAt: scenario.createdAt,
        updatedAt: scenario.createdAt,
      }));
    return [...urgent, ...workspace.orders];
  }, [scenario, workspace.orders, workspace.factory.id]);

  if (!scenario || !selectedCandidate) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
        <GitCompare className="mx-auto h-7 w-7 text-slate-400" />
        <h1 className="mt-3 text-base font-semibold text-[#172033]">
          No Disruption Scenarios Available
        </h1>
        <p className="mt-1 text-xs text-slate-600 max-w-md mx-auto">
          Run a factory disruption simulation in DisruptionOS to compare baseline, unmitigated
          disruption, and deterministic recovery strategies side-by-side.
        </p>
        <button
          type="button"
          onClick={() => navigate('/disruptionos')}
          className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#152B47]"
        >
          <ShieldAlert className="h-3.5 w-3.5" />
          <span>Open DisruptionOS Simulator</span>
        </button>
      </div>
    );
  }

  const recoveryCandidates = scenario.candidates.filter((c) => c.strategy !== 'BASELINE');
  const canApplySelected =
    can('APPLY_RECOVERY') &&
    scenario.status !== 'APPLIED' &&
    selectedCandidate.strategy !== 'BASELINE';

  const handleSelectCandidate = (cand: RecoveryCandidateResult) => {
    setActiveStrategy(cand.strategy);
    if (can('RUN_SIMULATION')) {
      selectScenarioStrategy(scenario.id, cand.strategy);
    }
  };

  const aiPayload = {
    scenarioName: scenario.scenarioName,
    events: scenario.events.map((e) => ({
      type: e.disruptionType,
      severity: e.severity,
      description: e.description,
      startAt: e.startAt,
      endAt: e.endAt,
    })),
    recommendedStrategy: scenario.recommendedStrategy,
    selectedStrategy: selectedCandidate.strategy,
    decisionExplanation: scenario.decisionExplanation,
    objectiveWeights: scenario.objectiveWeights,
    candidates: scenario.candidates.map((c) => ({
      strategy: c.strategy,
      label: c.label,
      rank: c.rank,
      isRecommended: c.isRecommended,
      onTimeOrders: c.schedule.metrics.onTimeOrders,
      atRiskOrders: c.schedule.metrics.atRiskOrders,
      lateOrders: c.schedule.metrics.lateOrders,
      unscheduledOperations: c.schedule.metrics.unscheduledOperations,
      weightedTardiness: c.schedule.metrics.totalWeightedTardiness,
      overtimeHours: c.schedule.metrics.totalOvertimeHours,
      incrementalTotalCost: c.incrementalTotalCost,
      changedOperations: c.changedOperationCount,
      scoreBreakdown: c.scoreBreakdown,
    })),
  };

  return (
    <div className="space-y-6">
      {/* Header & Scenario Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            Recovery Scenario Comparison
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Non-mutating side-by-side comparison of baseline, unmitigated disruption, and
            heuristic recovery candidates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Select disruption scenario"
            value={scenario.id}
            onChange={(e) => {
              setSelectedScenarioId(e.target.value);
              setActiveStrategy(null);
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#172033] max-w-xs"
          >
            {workspace.scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.scenarioName} ({s.status})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => navigate('/disruptionos')}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            New Simulation
          </button>

          {scenario.status === 'APPLIED' ? (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-1.5 text-xs font-semibold text-[#15803D]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Applied ({scenario.selectedRecoveryStrategy?.replace('_', ' ')})</span>
            </span>
          ) : (
            <button
              type="button"
              disabled={!canApplySelected}
              onClick={() => setConfirmApplyOpen(true)}
              title={
                !can('APPLY_RECOVERY')
                  ? 'Current role cannot apply recovery plans to live baseline'
                  : selectedCandidate.strategy === 'BASELINE'
                    ? 'Select a recovery strategy to apply'
                    : 'Explicitly approve and apply this recovery plan to the live baseline schedule'
              }
              className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#152B47] disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Approve & Apply {selectedCandidate.label}</span>
            </button>
          )}
        </div>
      </div>

      {/* Scenario Event Summary & Decision Rationale */}
      <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[#172033]">{scenario.scenarioName}</h2>
              <span className="font-mono text-[11px] text-slate-500">
                · Status: {scenario.status}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">{scenario.description}</p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            Analyzed {formatInTimezone(scenario.createdAt, workspace.factory.timezone)}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3 text-xs">
          <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-3">
            <p className="font-medium text-slate-500">Injected Disruption Events</p>
            <ul className="mt-1.5 space-y-1 text-[#172033]">
              {scenario.events.map((ev) => (
                <li key={ev.id} className="leading-snug">
                  <span className="font-mono font-semibold text-[#B91C1C]">
                    [{ev.severity}]
                  </span>{' '}
                  {ev.description}
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-3 lg:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium text-slate-500">
                Heuristic Recommendation & Transparent Decision Basis
              </p>
              <span className="font-mono text-[11px] font-semibold text-[#1E3A5F]">
                Top Ranked: {scenario.recommendedStrategy.replace('_', ' ')}
              </span>
            </div>
            <p className="mt-1.5 text-[#172033] leading-relaxed">
              {scenario.decisionExplanation}
            </p>
            <p className="mt-2 text-[11px] text-slate-500">
              Note: Ranking uses a deterministic composite heuristic penalty (unscheduled operations
              first, then priority-weighted tardiness, incremental cost, and schedule churn). It is
              a transparent decision aid rather than a globally optimal mathematical solver.
            </p>
          </div>
        </div>
      </section>

      {/* Side-by-Side Candidate Comparison Matrix */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">
              Side-by-Side Strategy Comparison
            </h2>
            <p className="text-xs text-slate-500">
              Click any strategy row to inspect its affected orders, objective penalty breakdown,
              and Gantt schedule below.
            </p>
          </div>
          {disruptedCandidate && baselineCandidate && (
            <div className="font-mono text-xs text-slate-600 tabular-nums">
              Unmitigated disruption added{' '}
              <span className="font-semibold text-[#B91C1C]">
                +{disruptedCandidate.delayAddedVsBaselineHours.toFixed(1)}h
              </span>{' '}
              aggregate delivery delay vs baseline
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-[#F8FAFC] text-slate-500">
                <th className="px-4 py-2.5 font-medium">Strategy</th>
                <th className="px-3 py-2.5 font-medium text-right">Rank</th>
                <th className="px-3 py-2.5 font-medium text-right">On-Time / Risk / Late</th>
                <th className="px-3 py-2.5 font-medium text-right">Unsched Ops</th>
                <th className="px-3 py-2.5 font-medium text-right">Weighted Tardiness</th>
                <th className="px-3 py-2.5 font-medium text-right">Overtime</th>
                <th className="px-3 py-2.5 font-medium text-right">Incremental Cost</th>
                <th className="px-3 py-2.5 font-medium text-right">Op Changes</th>
                <th className="px-4 py-2.5 font-medium text-right">Penalty Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {scenario.candidates.map((cand) => {
                const isSelected = cand.strategy === selectedCandidate.strategy;
                const m = cand.schedule.metrics;
                return (
                  <tr
                    key={cand.strategy}
                    onClick={() => handleSelectCandidate(cand)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#EEF2F7]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="recovery-strategy"
                          checked={isSelected}
                          onChange={() => handleSelectCandidate(cand)}
                          aria-label={`Select ${cand.label}`}
                          className="accent-[#1E3A5F]"
                        />
                        <div>
                          <p className="font-semibold text-[#172033]">
                            {cand.label}
                            {cand.isRecommended && (
                              <span className="ml-2 font-mono text-[11px] font-semibold text-[#15803D]">
                                [Recommended]
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-slate-500 max-w-xs truncate">
                            {cand.description}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                      {cand.strategy === 'BASELINE' ? 'Ref' : `#${cand.rank}`}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-[#15803D] font-medium">{m.onTimeOrders}</span>
                      {' / '}
                      <span className="text-[#B45309] font-medium">{m.atRiskOrders}</span>
                      {' / '}
                      <span className="text-[#B91C1C] font-medium">
                        {m.lateOrders + m.noCapacityOrders}
                      </span>
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular-nums font-medium ${
                        m.unscheduledOperations > 0 ? 'text-[#B91C1C]' : 'text-slate-700'
                      }`}
                    >
                      {m.unscheduledOperations}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#172033]">
                      {m.totalWeightedTardiness.toFixed(1)}h
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                      {m.totalOvertimeHours.toFixed(1)}h
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {cand.strategy === 'BASELINE'
                        ? '—'
                        : formatCurrency(cand.incrementalTotalCost, workspace.factory.currency)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                      {cand.changedOperationCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#172033]">
                      {cand.strategy === 'BASELINE'
                        ? '—'
                        : cand.scoreBreakdown.totalScore.toLocaleString('en-IN', {
                            maximumFractionDigits: 1,
                          })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Objective Score Breakdown & Selected Strategy Details */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-5 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">
              Objective Score Breakdown
            </h2>
            <p className="text-xs text-slate-500">
              Lower composite penalty indicates better recovery trade-off under configured weights.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 font-medium">Strategy</th>
                  <th className="py-2 text-right font-medium">Unsched</th>
                  <th className="py-2 text-right font-medium">Tardiness</th>
                  <th className="py-2 text-right font-medium">Cost</th>
                  <th className="py-2 text-right font-medium">Churn</th>
                  <th className="py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {recoveryCandidates.map((c) => (
                  <tr
                    key={c.strategy}
                    className={
                      c.strategy === selectedCandidate.strategy ? 'bg-[#EEF2F7] font-semibold' : ''
                    }
                  >
                    <td className="py-2 pr-2 font-sans text-[#172033]">{c.label}</td>
                    <td className="py-2 text-right text-slate-700">
                      {c.scoreBreakdown.unscheduledScore.toFixed(0)}
                    </td>
                    <td className="py-2 text-right text-slate-700">
                      {c.scoreBreakdown.weightedTardinessScore.toFixed(0)}
                    </td>
                    <td className="py-2 text-right text-slate-700">
                      {c.scoreBreakdown.incrementalCostScore.toFixed(1)}
                    </td>
                    <td className="py-2 text-right text-slate-700">
                      {c.scoreBreakdown.scheduleChurnScore.toFixed(0)}
                    </td>
                    <td className="py-2 text-right font-semibold text-[#172033]">
                      {c.scoreBreakdown.totalScore.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-3 text-[11px] text-slate-600 space-y-1 font-mono tabular-nums">
            <p className="font-sans font-medium text-slate-700">Applied Objective Weights</p>
            <p>
              Unscheduled Op: {scenario.objectiveWeights.unscheduledOperationPenalty} · Weighted
              Tardiness/h: {scenario.objectiveWeights.weightedTardinessPenaltyPerHour}
            </p>
            <p>
              Cost/1k {workspace.factory.currency}:{' '}
              {scenario.objectiveWeights.incrementalCostPenaltyPerThousand} · Schedule Churn/Op:{' '}
              {scenario.objectiveWeights.scheduleChangePenaltyPerOp}
            </p>
          </div>
        </section>

        {/* Affected Orders Impact Table */}
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-[#172033]">
                Order Delivery Impact — {selectedCandidate.label}
              </h2>
              <p className="text-xs text-slate-500">
                Comparison of baseline completion vs revised completion under selected strategy.
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {selectedCandidate.affectedOrders.length} impacted orders
            </span>
          </div>

          {selectedCandidate.affectedOrders.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No customer order completion dates shifted under {selectedCandidate.label}.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#F8FAFC] text-slate-500">
                    <th className="px-4 py-2 font-medium">Order</th>
                    <th className="px-3 py-2 font-medium">Priority</th>
                    <th className="px-3 py-2 font-medium">Baseline Finish</th>
                    <th className="px-3 py-2 font-medium">Revised Finish</th>
                    <th className="px-3 py-2 font-medium text-right">Delta</th>
                    <th className="px-4 py-2 font-medium text-right">Status Shift</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedCandidate.affectedOrders.map((ord) => (
                    <tr key={ord.orderId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <p className="font-mono font-semibold text-[#172033]">{ord.orderNumber}</p>
                        <p className="text-[11px] text-slate-500 truncate max-w-[160px]">
                          {ord.customerName}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700">
                        P{ord.priority} · {PRIORITY_LABELS[ord.priority]}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {formatInTimezone(ord.baselineCompletionAt, workspace.factory.timezone)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[#172033] tabular-nums whitespace-nowrap">
                        {formatInTimezone(ord.revisedCompletionAt, workspace.factory.timezone)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                          ord.delayDeltaHours > 0.1
                            ? 'text-[#B91C1C]'
                            : ord.delayDeltaHours < -0.1
                              ? 'text-[#15803D]'
                              : 'text-slate-600'
                        }`}
                      >
                        {ord.delayDeltaHours > 0 ? '+' : ''}
                        {ord.delayDeltaHours.toFixed(1)}h
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-[11px] whitespace-nowrap">
                        <span className={statusTextClass(ord.baselineStatus)}>
                          {ord.baselineStatus.replace('_', ' ')}
                        </span>
                        <ArrowRight className="mx-1 inline h-3 w-3 text-slate-400" />
                        <span className={`font-semibold ${statusTextClass(ord.revisedStatus)}`}>
                          {ord.revisedStatus.replace('_', ' ')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Before / After Interactive Gantt Comparison */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-[#172033]">
              Before / After Schedule Timeline Comparison
            </h2>
          </div>
          <div className="flex items-center rounded-md border border-slate-200 bg-white p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setGanttViewMode('COMPARISON')}
              className={`rounded px-2.5 py-1 font-medium ${
                ganttViewMode === 'COMPARISON'
                  ? 'bg-[#1E3A5F] text-white'
                  : 'text-slate-600 hover:text-[#172033]'
              }`}
            >
              Baseline vs {selectedCandidate.label}
            </button>
            <button
              type="button"
              onClick={() => setGanttViewMode('SELECTED_ONLY')}
              className={`rounded px-2.5 py-1 font-medium ${
                ganttViewMode === 'SELECTED_ONLY'
                  ? 'bg-[#1E3A5F] text-white'
                  : 'text-slate-600 hover:text-[#172033]'
              }`}
            >
              Selected Strategy Only
            </button>
          </div>
        </div>

        <ProductionGantt
          title={`Selected Strategy: ${selectedCandidate.label}`}
          machines={workspace.machines}
          orders={scenarioOrders}
          operations={selectedCandidate.schedule.operations}
          maintenanceWindows={
            selectedCandidate.strategy === 'BASELINE'
              ? workspace.maintenanceWindows
              : scenarioMaintenanceWindows
          }
          overtimeWindows={selectedCandidate.overtimeWindows}
          anchorTimeMs={anchorTimeMs}
          timezone={workspace.factory.timezone}
          compact={ganttViewMode === 'COMPARISON'}
        />

        {ganttViewMode === 'COMPARISON' &&
          baselineCandidate &&
          selectedCandidate.strategy !== 'BASELINE' && (
            <ProductionGantt
              title="Reference: Pre-Disruption Baseline Schedule"
              machines={workspace.machines}
              orders={workspace.orders}
              operations={baselineCandidate.schedule.operations}
              maintenanceWindows={workspace.maintenanceWindows}
              overtimeWindows={[]}
              anchorTimeMs={anchorTimeMs}
              timezone={workspace.factory.timezone}
              compact
            />
          )}
      </div>

      {/* Warning if strategy has unscheduled ops */}
      {selectedCandidate.schedule.metrics.unscheduledOperations > 0 && (
        <div className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">
              {selectedCandidate.schedule.metrics.unscheduledOperations} operation(s) remain
              unscheduled in {selectedCandidate.label}
            </p>
            <p className="mt-0.5">
              Consider authorizing additional overtime windows or evaluating Combined Recovery before
              applying this plan to the live shop floor.
            </p>
          </div>
        </div>
      )}

      {/* Optional Grounded AI Explanation */}
      <AiExplanationPanel
        contextType="DISRUPTION_RECOVERY"
        structuredData={aiPayload}
        buttonLabel="Summarize Recovery Trade-Offs"
      />

      {/* Explicit Approval Confirmation Dialog */}
      <ConfirmDialog
        open={confirmApplyOpen}
        title={`Approve & Apply "${selectedCandidate.label}"?`}
        description={`This will promote the disruption windows and recovery interventions from "${scenario.scenarioName}" (${selectedCandidate.label}) into your live factory baseline schedule. Completed operations remain locked.`}
        confirmLabel="Approve & Apply to Live Schedule"
        onCancel={() => setConfirmApplyOpen(false)}
        onConfirm={() => {
          applyApprovedScenario(scenario.id, selectedCandidate.strategy);
          setConfirmApplyOpen(false);
        }}
      />
    </div>
  );
};
