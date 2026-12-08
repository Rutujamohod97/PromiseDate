import React, { useMemo, useState } from 'react';
import { CalendarCheck, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { evaluatePromiseDate } from '../../lib/scheduler/engine';
import { formatInTimezone } from '../../lib/scheduler/calendar';
import {
  PRIORITY_LABELS,
  type CustomerOrder,
  type OrderMaterialRequirement,
  type OrderPriority,
} from '../../types/domain';
import { AiExplanationPanel } from '../../components/AiExplanationPanel';

export const PromiseDatePage: React.FC = () => {
  const { workspace, baselineSchedule, anchorTimeMs, createOrder, can, navigate } = useWorkspace();
  const tz = workspace.factory.timezone;

  const [mode, setMode] = useState<'NEW_PROPOSAL' | 'EXISTING_ORDER'>('NEW_PROPOSAL');
  const [selectedExistingId, setSelectedExistingId] = useState<string>(
    workspace.orders.find((o) => o.status === 'DRAFT')?.id ?? workspace.orders[0]?.id ?? '',
  );

  const [proposal, setProposal] = useState({
    orderNumber: `ORD-26-${1011 + workspace.orders.length}`,
    customerName: 'Kirloskar Automotive Systems',
    productId: workspace.products[0]?.id ?? '',
    quantity: 320,
    requestedDueAt: new Date(anchorTimeMs + 56 * 3_600_000).toISOString().slice(0, 16),
    priority: 2 as OrderPriority,
    materialDelayed: false,
    materialId: workspace.materials[1]?.id ?? '',
    materialArrivalAt: new Date(anchorTimeMs + 30 * 3_600_000).toISOString().slice(0, 16),
  });

  const [evaluatedKey, setEvaluatedKey] = useState(1);

  const evaluation = useMemo(() => {
    // Re-evaluate deterministically on input changes or explicit click
    void evaluatedKey;
    if (mode === 'EXISTING_ORDER') {
      const existing = workspace.orders.find((o) => o.id === selectedExistingId);
      if (!existing) return null;
      const reqs = workspace.orderMaterialRequirements.filter((r) => r.orderId === existing.id);
      return evaluatePromiseDate(workspace, existing, reqs, anchorTimeMs, baselineSchedule);
    }

    const dueIso = Number.isNaN(Date.parse(proposal.requestedDueAt))
      ? new Date(anchorTimeMs + 72 * 3_600_000).toISOString()
      : new Date(proposal.requestedDueAt).toISOString();

    const proposedOrder: CustomerOrder = {
      id: 'proposed-order-eval',
      factoryId: workspace.factory.id,
      orderNumber: proposal.orderNumber || 'PROPOSED-01',
      customerName: proposal.customerName || 'Prospective Customer',
      productId: proposal.productId,
      quantity: Math.max(1, Number(proposal.quantity) || 1),
      orderDate: new Date(anchorTimeMs).toISOString(),
      requestedDueAt: dueIso,
      priority: proposal.priority,
      status: 'CONFIRMED',
      notes: 'Evaluated via PromiseDate engine',
      createdAt: new Date(anchorTimeMs).toISOString(),
      updatedAt: new Date(anchorTimeMs).toISOString(),
    };

    const reqs: OrderMaterialRequirement[] =
      proposal.materialDelayed && proposal.materialId
        ? [
            {
              id: 'proposed-mat-req',
              orderId: proposedOrder.id,
              materialId: proposal.materialId,
              requiredQuantity: 300,
              availableQuantity: 0,
              expectedArrivalAt: proposal.materialArrivalAt
                ? new Date(proposal.materialArrivalAt).toISOString()
                : null,
              createdAt: new Date(anchorTimeMs).toISOString(),
            },
          ]
        : [];

    return evaluatePromiseDate(workspace, proposedOrder, reqs, anchorTimeMs, baselineSchedule);
  }, [
    evaluatedKey,
    mode,
    selectedExistingId,
    proposal,
    workspace,
    anchorTimeMs,
    baselineSchedule,
  ]);

  const handleConfirmAndSchedule = () => {
    if (!evaluation || mode !== 'NEW_PROPOSAL') return;
    const dueIso = new Date(proposal.requestedDueAt).toISOString();
    const matReqs =
      proposal.materialDelayed && proposal.materialId
        ? [
            {
              materialId: proposal.materialId,
              requiredQuantity: 300,
              availableQuantity: 0,
              expectedArrivalAt: proposal.materialArrivalAt
                ? new Date(proposal.materialArrivalAt).toISOString()
                : null,
            },
          ]
        : [];

    const created = createOrder(
      {
        orderNumber: proposal.orderNumber,
        customerName: proposal.customerName,
        productId: proposal.productId,
        quantity: Math.max(1, Number(proposal.quantity) || 1),
        orderDate: new Date().toISOString(),
        requestedDueAt: dueIso,
        priority: proposal.priority,
        status: 'CONFIRMED',
        notes: `PromiseDate evaluated (${evaluation.feasibility.decision})`,
      },
      matReqs,
    );
    if (created) {
      navigate('/production');
    }
  };

  const feas = evaluation?.feasibility ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            PromiseDate — Delivery Feasibility Engine
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Evaluates real finite machine capacity, shift calendars, route dependencies, and existing reservations without altering the baseline plan.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setMode('NEW_PROPOSAL')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === 'NEW_PROPOSAL'
                ? 'bg-[#1E3A5F] text-white'
                : 'text-slate-600 hover:text-[#172033]'
            }`}
          >
            New Order Inquiry
          </button>
          <button
            type="button"
            onClick={() => setMode('EXISTING_ORDER')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === 'EXISTING_ORDER'
                ? 'bg-[#1E3A5F] text-white'
                : 'text-slate-600 hover:text-[#172033]'
            }`}
          >
            Existing Order
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left Input Panel (4 cols) */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4 space-y-4">
          <h2 className="text-sm font-semibold text-[#172033] border-b border-slate-100 pb-2.5">
            {mode === 'NEW_PROPOSAL' ? 'Proposed Order Parameters' : 'Select Order to Evaluate'}
          </h2>

          {mode === 'EXISTING_ORDER' ? (
            <div className="space-y-3 text-xs">
              <label htmlFor="existing-ord-select" className="block font-medium text-slate-700">
                Customer Order
              </label>
              <select
                id="existing-ord-select"
                value={selectedExistingId}
                onChange={(e) => setSelectedExistingId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2"
              >
                {workspace.orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orderNumber} — {o.customerName} ({o.quantity} pcs, {o.status})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div>
                <label htmlFor="pd-order-num" className="block font-medium text-slate-700 mb-1">
                  Order Reference
                </label>
                <input
                  id="pd-order-num"
                  type="text"
                  value={proposal.orderNumber}
                  onChange={(e) => setProposal({ ...proposal, orderNumber: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                />
              </div>

              <div>
                <label htmlFor="pd-customer" className="block font-medium text-slate-700 mb-1">
                  Customer Name
                </label>
                <input
                  id="pd-customer"
                  type="text"
                  value={proposal.customerName}
                  onChange={(e) => setProposal({ ...proposal, customerName: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div>
                <label htmlFor="pd-product" className="block font-medium text-slate-700 mb-1">
                  Product & Routing
                </label>
                <select
                  id="pd-product"
                  value={proposal.productId}
                  onChange={(e) => setProposal({ ...proposal, productId: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                >
                  {workspace.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pd-qty" className="block font-medium text-slate-700 mb-1">
                    Quantity
                  </label>
                  <input
                    id="pd-qty"
                    type="number"
                    min={1}
                    max={50000}
                    value={proposal.quantity}
                    onChange={(e) =>
                      setProposal({ ...proposal, quantity: Math.max(1, Number(e.target.value)) })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="pd-priority" className="block font-medium text-slate-700 mb-1">
                    Priority
                  </label>
                  <select
                    id="pd-priority"
                    value={proposal.priority}
                    onChange={(e) =>
                      setProposal({
                        ...proposal,
                        priority: Number(e.target.value) as OrderPriority,
                      })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  >
                    {([1, 2, 3, 4, 5] as OrderPriority[]).map((p) => (
                      <option key={p} value={p}>
                        P{p} · {PRIORITY_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="pd-due" className="block font-medium text-slate-700 mb-1">
                  Requested Delivery Deadline (UTC)
                </label>
                <input
                  id="pd-due"
                  type="datetime-local"
                  value={proposal.requestedDueAt}
                  onChange={(e) => setProposal({ ...proposal, requestedDueAt: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                />
              </div>

              <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-3 space-y-2">
                <label className="flex items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={proposal.materialDelayed}
                    onChange={(e) =>
                      setProposal({ ...proposal, materialDelayed: e.target.checked })
                    }
                  />
                  <span>Simulate incoming raw material lead time</span>
                </label>
                {proposal.materialDelayed && (
                  <div className="space-y-2 pt-1">
                    <select
                      aria-label="Constrained material"
                      value={proposal.materialId}
                      onChange={(e) => setProposal({ ...proposal, materialId: e.target.value })}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                    >
                      {workspace.materials.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.materialCode} — {m.materialName}
                        </option>
                      ))}
                    </select>
                    <input
                      type="datetime-local"
                      aria-label="Material expected arrival"
                      value={proposal.materialArrivalAt}
                      onChange={(e) =>
                        setProposal({ ...proposal, materialArrivalAt: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="pt-2 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setEvaluatedKey((k) => k + 1)}
              className="w-full rounded-md bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#152B47]"
            >
              Evaluate Promise Date
            </button>
            {mode === 'NEW_PROPOSAL' && can('MANAGE_ORDERS') && feas && (
              <button
                type="button"
                onClick={handleConfirmAndSchedule}
                className="w-full rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-[#172033] hover:bg-slate-50"
              >
                Confirm & Add Order to Schedule
              </button>
            )}
          </div>
        </section>

        {/* Right Feasibility Verdict & Trace (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {!feas || !evaluation ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
              Select a product or order to calculate delivery feasibility.
            </div>
          ) : (
            <>
              {/* Decision Summary Card */}
              <section className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                  <div className="flex items-start gap-3">
                    {feas.decision === 'CAN_ACCEPT' ? (
                      <CheckCircle2 className="h-5 w-5 text-[#15803D] shrink-0 mt-0.5" />
                    ) : feas.decision === 'CAN_ACCEPT_WITH_RISK' ? (
                      <AlertTriangle className="h-5 w-5 text-[#B45309] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="h-5 w-5 text-[#B91C1C] shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="text-xs text-slate-500">PromiseDate Commercial Verdict</p>
                      <h2
                        className={`mt-0.5 text-lg font-semibold ${
                          feas.decision === 'CAN_ACCEPT'
                            ? 'text-[#15803D]'
                            : feas.decision === 'CAN_ACCEPT_WITH_RISK'
                              ? 'text-[#B45309]'
                              : 'text-[#B91C1C]'
                        }`}
                      >
                        {feas.decision.replace(/_/g, ' ')}
                      </h2>
                    </div>
                  </div>
                  <div className="text-right text-xs">
                    <p className="text-slate-500">Feasibility Status</p>
                    <p className="mt-0.5 font-mono font-semibold text-[#172033]">
                      {feas.feasibilityStatus}
                    </p>
                  </div>
                </div>

                <p className="mt-3 text-xs text-slate-700 leading-relaxed">{feas.explanation}</p>

                <div className="mt-4 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-4 text-xs">
                  <div>
                    <p className="text-slate-500">Requested Due ({tz})</p>
                    <p className="mt-1 font-mono font-semibold tabular-nums text-[#172033]">
                      {formatInTimezone(feas.requestedDueAt, tz)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Earliest Completion</p>
                    <p className="mt-1 font-mono font-semibold tabular-nums text-[#172033]">
                      {formatInTimezone(feas.plannedCompletionAt, tz)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Production / Wait Time</p>
                    <p className="mt-1 font-mono font-semibold tabular-nums text-[#172033]">
                      {(feas.totalProductionMinutes / 60).toFixed(1)}h /{' '}
                      {(feas.totalWaitingMinutes / 60).toFixed(1)}h
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Delivery Buffer / Variance</p>
                    <p
                      className={`mt-1 font-mono font-semibold tabular-nums ${
                        feas.slackHours === null || feas.slackHours < 0
                          ? 'text-[#B91C1C]'
                          : feas.slackHours <= workspace.factory.riskBufferHours
                            ? 'text-[#B45309]'
                            : 'text-[#15803D]'
                      }`}
                    >
                      {feas.slackHours === null
                        ? 'Unschedulable'
                        : feas.slackHours >= 0
                          ? `+${feas.slackHours.toFixed(1)}h early`
                          : `${feas.slackHours.toFixed(1)}h late`}
                    </p>
                  </div>
                </div>
              </section>

              {/* Operation-by-Operation Allocation Trace */}
              <section className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#172033]">
                      Calculated Operation Sequence & Machine Allocations
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Duration formula: Setup Time + (Order Quantity × Run Time per Unit)
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    {feas.allocatedOperations}/{feas.totalOperations} ops allocated
                  </span>
                </div>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3 font-medium">Seq</th>
                        <th className="py-2 pr-3 font-medium">Operation</th>
                        <th className="py-2 pr-3 font-medium">Machine</th>
                        <th className="py-2 pr-3 font-medium text-right">Setup + Run</th>
                        <th className="py-2 pr-3 font-medium text-right">Queue Wait</th>
                        <th className="py-2 pr-3 font-medium">Start ({tz})</th>
                        <th className="py-2 font-medium">End ({tz})</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {evaluation.operations.map((op) => (
                        <tr key={op.id}>
                          <td className="py-2.5 pr-3 font-mono text-slate-500">
                            {op.sequenceNumber}
                          </td>
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-[#172033]">{op.operationName}</p>
                            {op.blockingReason && (
                              <p className="text-[#B91C1C] mt-0.5">{op.blockingReason}</p>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[#172033] whitespace-nowrap">
                            {op.machineCode ?? '—'}
                            {op.usedAlternateMachine && (
                              <span className="ml-1 font-sans text-slate-500">(Alt)</span>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {op.setupDurationMinutes}m + {op.runDurationMinutes}m ={' '}
                            <span className="font-semibold">{op.totalDurationMinutes}m</span>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600">
                            {op.waitingMinutes}m
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatInTimezone(op.startAt, tz)}
                          </td>
                          <td className="py-2.5 font-mono tabular-nums text-[#172033] whitespace-nowrap">
                            {formatInTimezone(op.endAt, tz)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Impact on Existing Committed Orders */}
              {evaluation.impactedExistingOrders.length > 0 && (
                <section className="rounded-lg border border-slate-200 bg-white p-5">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                    <CalendarCheck className="h-4 w-4 text-[#B45309]" />
                    <h3 className="text-sm font-semibold text-[#172033]">
                      Capacity Trade-Off: Impact on Existing Commitments (
                      {evaluation.impactedExistingOrders.length})
                    </h3>
                  </div>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3 font-medium">Order</th>
                          <th className="py-2 pr-3 font-medium">Customer</th>
                          <th className="py-2 pr-3 font-medium">Baseline Finish</th>
                          <th className="py-2 pr-3 font-medium">Revised Finish</th>
                          <th className="py-2 text-right font-medium">Shift</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {evaluation.impactedExistingOrders.map((imp) => (
                          <tr key={imp.orderNumber}>
                            <td className="py-2 pr-3 font-mono font-medium text-[#172033]">
                              {imp.orderNumber}
                            </td>
                            <td className="py-2 pr-3 text-slate-700">{imp.customerName}</td>
                            <td className="py-2 pr-3 font-mono tabular-nums text-slate-600">
                              {formatInTimezone(imp.baselineCompletionAt, tz)}
                            </td>
                            <td className="py-2 pr-3 font-mono tabular-nums text-[#172033]">
                              {formatInTimezone(imp.newCompletionAt, tz)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums font-medium text-[#B45309]">
                              +{imp.delayAddedHours.toFixed(1)}h
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              <AiExplanationPanel
                contextType="PROMISE_DATE"
                buttonLabel="Explain Delivery Feasibility"
                structuredData={{
                  orderNumber: feas.orderNumber,
                  productName: feas.productName,
                  quantity: feas.quantity,
                  decision: feas.decision,
                  feasibilityStatus: feas.feasibilityStatus,
                  requestedDueAt: feas.requestedDueAt,
                  plannedCompletionAt: feas.plannedCompletionAt,
                  slackHours: feas.slackHours,
                  totalProductionMinutes: feas.totalProductionMinutes,
                  totalWaitingMinutes: feas.totalWaitingMinutes,
                  bottleneckMachineCode: feas.bottleneckMachineCode,
                  materialConstraints: feas.materialConstraints,
                  machineConstraints: feas.machineConstraints,
                  impactedExistingOrders: evaluation.impactedExistingOrders,
                }}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
};
