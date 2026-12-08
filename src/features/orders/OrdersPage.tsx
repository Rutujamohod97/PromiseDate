import React, { useMemo, useState } from 'react';
import { z } from 'zod';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatInTimezone } from '../../lib/scheduler/calendar';
import {
  PRIORITY_LABELS,
  type CustomerOrder,
  type OrderPriority,
  type OrderStatus,
} from '../../types/domain';
import { ConfirmDialog } from '../../components/Layout';

const orderFormSchema = z.object({
  orderNumber: z.string().trim().min(2, 'Order number is required').max(40),
  customerName: z.string().trim().min(2, 'Customer name is required').max(120),
  productId: z.string().min(1, 'Select a product'),
  quantity: z.number().int().positive('Quantity must be greater than 0').max(100000),
  requestedDueAt: z.string().min(1, 'Requested due date is required'),
  priority: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
  status: z.enum([
    'DRAFT',
    'CONFIRMED',
    'PLANNED',
    'IN_PROGRESS',
    'COMPLETED',
    'DELAYED',
    'CANCELLED',
  ]),
  notes: z.string().max(600),
  materialId: z.string().optional(),
  requiredQty: z.number().nonnegative().optional(),
  availableQty: z.number().nonnegative().optional(),
  expectedArrivalAt: z.string().optional(),
});

const PAGE_SIZE = 7;

export const OrdersPage: React.FC = () => {
  const {
    workspace,
    baselineSchedule,
    anchorTimeMs,
    can,
    createOrder,
    updateOrder,
    deleteOrder,
    navigate,
    globalSearch,
  } = useWorkspace();

  const tz = workspace.factory.timezone;
  const [search, setSearch] = useState(globalSearch);
  const [statusFilter, setStatusFilter] = useState<'ALL' | OrderStatus>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | OrderPriority>('ALL');
  const [sortField, setSortField] = useState<'requestedDueAt' | 'priority' | 'quantity'>('requestedDueAt');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(1);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<CustomerOrder | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CustomerOrder | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomerOrder | null>(null);

  const [formState, setFormState] = useState({
    orderNumber: '',
    customerName: '',
    productId: workspace.products[0]?.id ?? '',
    quantity: 200,
    requestedDueAt: new Date(anchorTimeMs + 72 * 3_600_000).toISOString().slice(0, 16),
    priority: 2 as OrderPriority,
    status: 'CONFIRMED' as OrderStatus,
    notes: '',
    hasMaterialConstraint: false,
    materialId: workspace.materials[0]?.id ?? '',
    requiredQty: 250,
    availableQty: 100,
    expectedArrivalAt: new Date(anchorTimeMs + 24 * 3_600_000).toISOString().slice(0, 16),
  });
  const [formErrors, setFormErrors] = useState<string[]>([]);

  const productMap = useMemo(
    () => new Map(workspace.products.map((p) => [p.id, p])),
    [workspace.products],
  );
  const feasMap = useMemo(
    () => new Map(baselineSchedule.orderFeasibilities.map((f) => [f.orderId, f])),
    [baselineSchedule.orderFeasibilities],
  );

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.orders
      .filter((o) => {
        if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
        if (priorityFilter !== 'ALL' && o.priority !== priorityFilter) return false;
        if (q) {
          const prod = productMap.get(o.productId);
          const match =
            o.orderNumber.toLowerCase().includes(q) ||
            o.customerName.toLowerCase().includes(q) ||
            (prod?.name.toLowerCase().includes(q) ?? false);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortField === 'requestedDueAt') {
          cmp = Date.parse(a.requestedDueAt) - Date.parse(b.requestedDueAt);
        } else if (sortField === 'priority') {
          cmp = a.priority - b.priority;
        } else {
          cmp = a.quantity - b.quantity;
        }
        return sortAsc ? cmp : -cmp;
      });
  }, [workspace.orders, statusFilter, priorityFilter, search, productMap, sortField, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedOrders = filteredOrders.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const selectedOrder = workspace.orders.find((o) => o.id === selectedOrderId) ?? null;
  const selectedFeas = selectedOrder ? feasMap.get(selectedOrder.id) ?? null : null;
  const selectedOps = selectedOrder
    ? baselineSchedule.operations
        .filter((op) => op.orderId === selectedOrder.id)
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
    : [];

  const openNewModal = () => {
    setEditingOrder(null);
    setFormErrors([]);
    const nextNum = `ORD-26-${1011 + workspace.orders.length}`;
    setFormState({
      orderNumber: nextNum,
      customerName: '',
      productId: workspace.products[0]?.id ?? '',
      quantity: 200,
      requestedDueAt: new Date(anchorTimeMs + 72 * 3_600_000).toISOString().slice(0, 16),
      priority: 2,
      status: 'CONFIRMED',
      notes: '',
      hasMaterialConstraint: false,
      materialId: workspace.materials[0]?.id ?? '',
      requiredQty: 250,
      availableQty: 100,
      expectedArrivalAt: new Date(anchorTimeMs + 24 * 3_600_000).toISOString().slice(0, 16),
    });
    setModalOpen(true);
  };

  const openEditModal = (order: CustomerOrder) => {
    setEditingOrder(order);
    setFormErrors([]);
    const existingReq = workspace.orderMaterialRequirements.find((r) => r.orderId === order.id);
    setFormState({
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      productId: order.productId,
      quantity: order.quantity,
      requestedDueAt: new Date(order.requestedDueAt).toISOString().slice(0, 16),
      priority: order.priority,
      status: order.status,
      notes: order.notes,
      hasMaterialConstraint: Boolean(existingReq && existingReq.availableQuantity < existingReq.requiredQuantity),
      materialId: existingReq?.materialId ?? workspace.materials[0]?.id ?? '',
      requiredQty: existingReq?.requiredQuantity ?? 200,
      availableQty: existingReq?.availableQuantity ?? 100,
      expectedArrivalAt: existingReq?.expectedArrivalAt
        ? new Date(existingReq.expectedArrivalAt).toISOString().slice(0, 16)
        : new Date(anchorTimeMs + 24 * 3_600_000).toISOString().slice(0, 16),
    });
    setModalOpen(true);
  };

  const handleSaveOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = orderFormSchema.safeParse({
      orderNumber: formState.orderNumber,
      customerName: formState.customerName,
      productId: formState.productId,
      quantity: Number(formState.quantity),
      requestedDueAt: formState.requestedDueAt,
      priority: formState.priority,
      status: formState.status,
      notes: formState.notes,
    });

    if (!parsed.success) {
      setFormErrors(parsed.error.issues.map((i) => i.message));
      return;
    }

    const dueIso = new Date(parsed.data.requestedDueAt).toISOString();
    if (Number.isNaN(Date.parse(dueIso))) {
      setFormErrors(['Invalid requested due date.']);
      return;
    }

    const matReqs = formState.hasMaterialConstraint && formState.materialId
      ? [
          {
            materialId: formState.materialId,
            requiredQuantity: Number(formState.requiredQty) || 100,
            availableQuantity: Number(formState.availableQty) || 0,
            expectedArrivalAt: formState.expectedArrivalAt
              ? new Date(formState.expectedArrivalAt).toISOString()
              : null,
          },
        ]
      : [];

    if (editingOrder) {
      updateOrder(
        editingOrder.id,
        {
          orderNumber: parsed.data.orderNumber,
          customerName: parsed.data.customerName,
          productId: parsed.data.productId,
          quantity: parsed.data.quantity,
          requestedDueAt: dueIso,
          priority: parsed.data.priority,
          status: parsed.data.status,
          notes: parsed.data.notes,
        },
        matReqs,
      );
    } else {
      createOrder(
        {
          orderNumber: parsed.data.orderNumber,
          customerName: parsed.data.customerName,
          productId: parsed.data.productId,
          quantity: parsed.data.quantity,
          orderDate: new Date().toISOString(),
          requestedDueAt: dueIso,
          priority: parsed.data.priority,
          status: parsed.data.status,
          notes: parsed.data.notes,
        },
        matReqs,
      );
    }
    setModalOpen(false);
  };

  const toggleSort = (field: 'requestedDueAt' | 'priority' | 'quantity') => {
    if (sortField === field) {
      setSortAsc((a) => !a);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            Customer Orders
          </h1>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {workspace.orders.length} total orders · Priority 1 (Critical) schedules ahead of Priority 5 (Lowest)
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate('/promisedate')}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-[#172033] hover:bg-slate-50 whitespace-nowrap"
          >
            Evaluate in PromiseDate
          </button>
          {can('MANAGE_ORDERS') && (
            <button
              type="button"
              onClick={openNewModal}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#152B47] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Order</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by order #, customer, or product..."
            aria-label="Filter orders"
            className="w-full rounded-md border border-slate-200 bg-[#F8FAFC] py-1.5 pl-8 pr-3 text-xs text-[#172033] focus:border-[#2563EB] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by order status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | OrderStatus);
              setPage(1);
            }}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="PLANNED">Planned</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => {
              const val = e.target.value;
              setPriorityFilter(val === 'ALL' ? 'ALL' : (Number(val) as OrderPriority));
              setPage(1);
            }}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="ALL">All Priorities</option>
            <option value="1">P1 · Critical</option>
            <option value="2">P2 · High</option>
            <option value="3">P3 · Normal</option>
            <option value="4">P4 · Low</option>
            <option value="5">P5 · Lowest</option>
          </select>
        </div>
      </div>

      {/* Orders Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-[#F8FAFC] text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-medium">Order #</th>
                <th className="px-4 py-2.5 font-medium">Customer</th>
                <th className="px-4 py-2.5 font-medium">Product</th>
                <th className="px-4 py-2.5 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('quantity')}
                    className="inline-flex items-center gap-1 hover:text-[#172033]"
                  >
                    <span>Qty</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('priority')}
                    className="inline-flex items-center gap-1 hover:text-[#172033]"
                  >
                    <span>Priority</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('requestedDueAt')}
                    className="inline-flex items-center gap-1 hover:text-[#172033]"
                  >
                    <span>Due Date ({tz})</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-2.5 font-medium">Order State</th>
                <th className="px-4 py-2.5 font-medium">Delivery Feasibility</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No orders match the current filters.
                  </td>
                </tr>
              ) : (
                pagedOrders.map((order) => {
                  const prod = productMap.get(order.productId);
                  const feas = feasMap.get(order.id);
                  return (
                    <tr
                      key={order.id}
                      className={`hover:bg-slate-50/80 ${
                        selectedOrderId === order.id ? 'bg-slate-50' : ''
                      }`}
                    >
                      <td className="px-4 py-3 font-mono font-semibold text-[#172033] whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(order.id)}
                          className="hover:underline text-left"
                        >
                          {order.orderNumber}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{order.customerName}</td>
                      <td className="px-4 py-3 text-slate-700">
                        <span className="font-mono text-slate-500">{prod?.sku}</span>{' '}
                        {prod?.name ?? 'Unknown'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#172033]">
                        {order.quantity.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            order.priority === 1
                              ? 'text-[#B91C1C]'
                              : order.priority === 2
                                ? 'text-[#B45309]'
                                : 'text-slate-700'
                          }`}
                        >
                          P{order.priority} · {PRIORITY_LABELS[order.priority]}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatInTimezone(order.requestedDueAt, tz)}
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        {order.status.replace('_', ' ')}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {!feas ? (
                          <span className="text-slate-400">
                            {order.status === 'DRAFT' ? 'Draft (Not Scheduled)' : '—'}
                          </span>
                        ) : (
                          <span
                            className={`font-medium ${
                              feas.feasibilityStatus === 'ON_TIME'
                                ? 'text-[#15803D]'
                                : feas.feasibilityStatus === 'AT_RISK'
                                  ? 'text-[#B45309]'
                                  : 'text-[#B91C1C]'
                            }`}
                          >
                            {feas.feasibilityStatus === 'ON_TIME'
                              ? 'On Time'
                              : feas.feasibilityStatus === 'AT_RISK'
                                ? `At Risk (${feas.slackHours?.toFixed(1)}h)`
                                : feas.feasibilityStatus === 'LATE'
                                  ? `Late (+${feas.hoursLate.toFixed(1)}h)`
                                  : 'No Capacity'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(order.id)}
                          className="text-[#1E3A5F] font-medium hover:underline"
                        >
                          Details
                        </button>
                        {can('MANAGE_ORDERS') && order.status === 'DRAFT' && (
                          <button
                            type="button"
                            onClick={() => updateOrder(order.id, { status: 'CONFIRMED' })}
                            className="text-[#15803D] font-medium hover:underline"
                          >
                            Confirm
                          </button>
                        )}
                        {can('MANAGE_ORDERS') && order.status !== 'COMPLETED' && (
                          <button
                            type="button"
                            onClick={() => openEditModal(order)}
                            className="text-slate-600 hover:text-[#172033] hover:underline"
                          >
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs text-slate-600">
          <span className="tabular-nums">
            Showing {filteredOrders.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–
            {Math.min(currentPage * PAGE_SIZE, filteredOrders.length)} of {filteredOrders.length}{' '}
            orders
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
              className="rounded border border-slate-200 p-1 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-2 font-mono tabular-nums">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next page"
              className="rounded border border-slate-200 p-1 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Order Detail Drawer */}
      {selectedOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Order details for ${selectedOrder.orderNumber}`}
          className="fixed inset-0 z-40 flex justify-end bg-slate-900/30"
        >
          <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-[#172033] font-mono">
                  {selectedOrder.orderNumber}
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedOrder.customerName} · {productMap.get(selectedOrder.productId)?.name} ({selectedOrder.quantity} pcs)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrderId(null)}
                aria-label="Close order details"
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {/* Feasibility Summary */}
              <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#172033]">Delivery Feasibility</span>
                  <span
                    className={`font-semibold ${
                      !selectedFeas
                        ? 'text-slate-500'
                        : selectedFeas.feasibilityStatus === 'ON_TIME'
                          ? 'text-[#15803D]'
                          : selectedFeas.feasibilityStatus === 'AT_RISK'
                            ? 'text-[#B45309]'
                            : 'text-[#B91C1C]'
                    }`}
                  >
                    {selectedFeas ? selectedFeas.decision.replace(/_/g, ' ') : 'NOT SCHEDULED'}
                  </span>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  {selectedFeas
                    ? selectedFeas.explanation
                    : 'Confirm this draft order to allocate finite machine capacity in the baseline plan.'}
                </p>
                {selectedFeas && (
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200 font-mono tabular-nums">
                    <div>
                      <span className="text-slate-500 block font-sans">Requested Due</span>
                      <span className="text-[#172033]">
                        {formatInTimezone(selectedFeas.requestedDueAt, tz)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block font-sans">Planned Completion</span>
                      <span className="text-[#172033]">
                        {formatInTimezone(selectedFeas.plannedCompletionAt, tz)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Priority & Status Controls */}
              {can('MANAGE_ORDERS') && selectedOrder.status !== 'COMPLETED' && (
                <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-2">
                    <label htmlFor="drawer-priority" className="text-slate-600 font-medium">
                      Priority:
                    </label>
                    <select
                      id="drawer-priority"
                      value={selectedOrder.priority}
                      onChange={(e) =>
                        updateOrder(selectedOrder.id, {
                          priority: Number(e.target.value) as OrderPriority,
                        })
                      }
                      className="rounded border border-slate-300 px-2 py-1 text-xs"
                    >
                      {([1, 2, 3, 4, 5] as OrderPriority[]).map((p) => (
                        <option key={p} value={p}>
                          P{p} · {PRIORITY_LABELS[p]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedOrder.status === 'DRAFT' && (
                    <button
                      type="button"
                      onClick={() => updateOrder(selectedOrder.id, { status: 'CONFIRMED' })}
                      className="rounded-md bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#152B47]"
                    >
                      Confirm Order
                    </button>
                  )}
                  {selectedOrder.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      onClick={() => setCancelTarget(selectedOrder)}
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-slate-50"
                    >
                      Cancel Order
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(selectedOrder)}
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Delete
                  </button>
                </div>
              )}

              {/* Operation Sequence Schedule */}
              <div>
                <h3 className="font-semibold text-[#172033] mb-2">
                  Scheduled Routing Operations ({selectedOps.length})
                </h3>
                {selectedOps.length === 0 ? (
                  <p className="text-slate-500">No operations allocated for this order.</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    {selectedOps.map((op) => (
                      <div key={op.id} className="p-3 flex items-start justify-between gap-3">
                        <div>
                          <p className="font-medium text-[#172033]">
                            {op.sequenceNumber}. {op.operationName}{' '}
                            <span className="font-mono text-slate-500">({op.operationCode})</span>
                          </p>
                          <p className="mt-0.5 text-slate-600 font-mono tabular-nums">
                            {op.machineCode ?? 'Unassigned'} · {op.setupDurationMinutes}m setup +{' '}
                            {op.runDurationMinutes}m run = {op.totalDurationMinutes}m
                            {op.usedAlternateMachine ? ' · Alternate Machine' : ''}
                          </p>
                          {op.blockingReason && (
                            <p className="mt-1 text-[#B91C1C]">{op.blockingReason}</p>
                          )}
                        </div>
                        <div className="text-right font-mono tabular-nums whitespace-nowrap">
                          <p className="text-[#172033]">{formatInTimezone(op.startAt, tz)}</p>
                          <p className="text-slate-500">{formatInTimezone(op.endAt, tz)}</p>
                          <p className="mt-0.5 font-sans text-slate-600">{op.status}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedOrder.notes && (
                <div>
                  <h3 className="font-semibold text-[#172033] mb-1">Order Notes</h3>
                  <p className="text-slate-600">{selectedOrder.notes}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Order Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="order-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-5 shadow-sm max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 id="order-modal-title" className="text-base font-semibold text-[#172033]">
                {editingOrder ? `Edit Order ${editingOrder.orderNumber}` : 'Create Customer Order'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formErrors.length > 0 && (
              <div className="mt-3 rounded-md border border-red-200 bg-red-50/50 p-3 text-xs text-[#B91C1C]">
                {formErrors.map((err, i) => (
                  <p key={i}>{err}</p>
                ))}
              </div>
            )}

            <form onSubmit={handleSaveOrder} className="mt-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ord-num" className="block font-medium text-slate-700 mb-1">
                    Order Number
                  </label>
                  <input
                    id="ord-num"
                    type="text"
                    required
                    value={formState.orderNumber}
                    onChange={(e) => setFormState({ ...formState, orderNumber: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="ord-status" className="block font-medium text-slate-700 mb-1">
                    Status
                  </label>
                  <select
                    id="ord-status"
                    value={formState.status}
                    onChange={(e) =>
                      setFormState({ ...formState, status: e.target.value as OrderStatus })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  >
                    <option value="DRAFT">Draft</option>
                    <option value="CONFIRMED">Confirmed</option>
                    <option value="PLANNED">Planned</option>
                    <option value="IN_PROGRESS">In Progress</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="ord-customer" className="block font-medium text-slate-700 mb-1">
                  Customer Name
                </label>
                <input
                  id="ord-customer"
                  type="text"
                  required
                  value={formState.customerName}
                  onChange={(e) => setFormState({ ...formState, customerName: e.target.value })}
                  placeholder="e.g., Kirloskar Automotive Systems"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ord-product" className="block font-medium text-slate-700 mb-1">
                    Product
                  </label>
                  <select
                    id="ord-product"
                    value={formState.productId}
                    onChange={(e) => setFormState({ ...formState, productId: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  >
                    {workspace.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="ord-qty" className="block font-medium text-slate-700 mb-1">
                    Quantity (Pieces)
                  </label>
                  <input
                    id="ord-qty"
                    type="number"
                    min={1}
                    required
                    value={formState.quantity}
                    onChange={(e) =>
                      setFormState({ ...formState, quantity: Number(e.target.value) })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ord-due" className="block font-medium text-slate-700 mb-1">
                    Requested Delivery Date (UTC)
                  </label>
                  <input
                    id="ord-due"
                    type="datetime-local"
                    required
                    value={formState.requestedDueAt}
                    onChange={(e) =>
                      setFormState({ ...formState, requestedDueAt: e.target.value })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="ord-prio" className="block font-medium text-slate-700 mb-1">
                    Priority
                  </label>
                  <select
                    id="ord-prio"
                    value={formState.priority}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        priority: Number(e.target.value) as OrderPriority,
                      })
                    }
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  >
                    {([1, 2, 3, 4, 5] as OrderPriority[]).map((p) => (
                      <option key={p} value={p}>
                        {p} — {PRIORITY_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Optional Material Shortage Constraint */}
              <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-3 space-y-2.5">
                <label className="flex items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={formState.hasMaterialConstraint}
                    onChange={(e) =>
                      setFormState({ ...formState, hasMaterialConstraint: e.target.checked })
                    }
                  />
                  <span>Has pending raw material arrival constraint</span>
                </label>

                {formState.hasMaterialConstraint && (
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div className="col-span-2">
                      <label htmlFor="ord-mat" className="block text-slate-600 mb-1">
                        Material
                      </label>
                      <select
                        id="ord-mat"
                        value={formState.materialId}
                        onChange={(e) =>
                          setFormState({ ...formState, materialId: e.target.value })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                      >
                        {workspace.materials.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.materialCode} — {m.materialName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ord-req-qty" className="block text-slate-600 mb-1">
                        Required Qty
                      </label>
                      <input
                        id="ord-req-qty"
                        type="number"
                        value={formState.requiredQty}
                        onChange={(e) =>
                          setFormState({ ...formState, requiredQty: Number(e.target.value) })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="ord-avail-qty" className="block text-slate-600 mb-1">
                        Available Now
                      </label>
                      <input
                        id="ord-avail-qty"
                        type="number"
                        value={formState.availableQty}
                        onChange={(e) =>
                          setFormState({ ...formState, availableQty: Number(e.target.value) })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                      />
                    </div>
                    <div className="col-span-2">
                      <label htmlFor="ord-mat-eta" className="block text-slate-600 mb-1">
                        Expected Material Arrival (leave empty if unknown to block release)
                      </label>
                      <input
                        id="ord-mat-eta"
                        type="datetime-local"
                        value={formState.expectedArrivalAt}
                        onChange={(e) =>
                          setFormState({ ...formState, expectedArrivalAt: e.target.value })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="ord-notes" className="block font-medium text-slate-700 mb-1">
                  Notes
                </label>
                <textarea
                  id="ord-notes"
                  rows={2}
                  value={formState.notes}
                  onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#152B47]"
                >
                  {editingOrder ? 'Save Changes' : 'Create Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={`Cancel order ${cancelTarget?.orderNumber}?`}
        description="Cancelling this order removes its future planned operations from the finite-capacity schedule."
        confirmLabel="Cancel Order"
        destructive
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => {
          if (cancelTarget) {
            updateOrder(cancelTarget.id, { status: 'CANCELLED' });
            setCancelTarget(null);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete order ${deleteTarget?.orderNumber}?`}
        description="This permanently removes the order and its material requirements from the workspace."
        confirmLabel="Delete Permanently"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteOrder(deleteTarget.id);
            if (selectedOrderId === deleteTarget.id) setSelectedOrderId(null);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
};
