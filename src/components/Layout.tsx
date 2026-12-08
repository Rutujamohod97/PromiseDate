import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarClock,
  ClipboardList,
  Factory as FactoryIcon,
  GitCompare,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Search,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useWorkspace, type AppRoute } from '../context/WorkspaceContext';
import type { UserRole } from '../types/domain';
import { formatInTimezone } from '../lib/scheduler/calendar';

const NAV_ITEMS: Array<{
  route: AppRoute;
  label: string;
  section: 'PLANNING' | 'DISRUPTION' | 'SYSTEM';
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { route: '/dashboard', label: 'Overview', section: 'PLANNING', icon: LayoutDashboard },
  { route: '/orders', label: 'Orders', section: 'PLANNING', icon: ClipboardList },
  { route: '/promisedate', label: 'PromiseDate', section: 'PLANNING', icon: CalendarClock },
  { route: '/production', label: 'Production Planning', section: 'PLANNING', icon: Activity },
  { route: '/factory', label: 'Factory Resources', section: 'PLANNING', icon: FactoryIcon },
  { route: '/disruptionos', label: 'DisruptionOS', section: 'DISRUPTION', icon: ShieldAlert },
  { route: '/scenarios', label: 'Scenario Comparison', section: 'DISRUPTION', icon: GitCompare },
  { route: '/analytics', label: 'Analytics', section: 'SYSTEM', icon: BarChart3 },
  { route: '/settings', label: 'Settings', section: 'SYSTEM', icon: Settings },
];

const ROUTE_TITLES: Record<AppRoute, string> = {
  '/dashboard': 'Executive Overview',
  '/orders': 'Customer Orders',
  '/promisedate': 'PromiseDate Evaluator',
  '/production': 'Production Planning',
  '/factory': 'Factory Resources',
  '/disruptionos': 'DisruptionOS Simulator',
  '/scenarios': 'Scenario Comparison',
  '/analytics': 'Manufacturing Analytics',
  '/settings': 'Factory Settings & Access',
};

const ROLE_LABELS: Record<UserRole, string> = {
  OWNER_ADMIN: 'Owner / Admin',
  PRODUCTION_PLANNER: 'Production Planner',
  OPERATOR: 'Shop-Floor Operator',
  VIEWER: 'Read-Only Viewer',
};

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    route,
    navigate,
    workspace,
    baselineSchedule,
    user,
    isDemoMode,
    activeRole,
    setActiveRole,
    globalSearch,
    setGlobalSearch,
    toasts,
    dismissToast,
    signInWithGoogle,
    signOutUser,
  } = useWorkspace();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);

  const searchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (q.length < 2) return null;
    const matchedOrders = workspace.orders
      .filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q),
      )
      .slice(0, 4);
    const matchedMachines = workspace.machines
      .filter(
        (m) =>
          m.machineCode.toLowerCase().includes(q) ||
          m.machineName.toLowerCase().includes(q),
      )
      .slice(0, 3);
    return { matchedOrders, matchedMachines };
  }, [globalSearch, workspace.orders, workspace.machines]);

  const alertCount = baselineSchedule.insights.filter(
    (i) => i.severity === 'CRITICAL' || i.severity === 'WARNING',
  ).length;

  const formattedDate = useMemo(
    () =>
      formatInTimezone(new Date().toISOString(), workspace.factory.timezone, {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
    [workspace.factory.timezone],
  );

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-[#101B2D] text-[#CBD5E1]">
      <div className="flex h-14 items-center justify-between border-b border-slate-800 px-5">
        <a
          href="/dashboard"
          onClick={(e) => {
            e.preventDefault();
            navigate('/dashboard');
            setMobileMenuOpen(false);
          }}
          className="text-base font-semibold tracking-tight text-white whitespace-nowrap"
        >
          PromiseDate
        </a>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="rounded p-1 text-slate-400 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="border-b border-slate-800 px-5 py-3">
        <p className="text-xs font-medium text-slate-400">Active Facility</p>
        <p className="mt-0.5 truncate text-sm font-medium text-white">
          {workspace.factory.name}
        </p>
        <p className="mt-0.5 text-xs text-slate-400 font-mono tabular-nums">
          {workspace.factory.factoryCode} · {workspace.factory.timezone}
        </p>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Main navigation">
        {(['PLANNING', 'DISRUPTION', 'SYSTEM'] as const).map((group) => {
          const groupLabel =
            group === 'PLANNING'
              ? 'Production Planning'
              : group === 'DISRUPTION'
                ? 'Disruption Recovery'
                : 'Insights & Admin';
          return (
            <div key={group}>
              <p className="px-2.5 pb-1.5 text-xs font-medium text-slate-400">
                {groupLabel}
              </p>
              <div className="space-y-0.5">
                {NAV_ITEMS.filter((i) => i.section === group).map((item) => {
                  const Icon = item.icon;
                  const active = route === item.route;
                  return (
                    <a
                      key={item.route}
                      href={item.route}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(item.route);
                        setMobileMenuOpen(false);
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
                        active
                          ? 'bg-[#1D3252] text-white'
                          : 'text-slate-300 hover:bg-[#16253D] hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0 text-slate-400" />
                      <span>{item.label}</span>
                    </a>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-4 space-y-2.5">
        <div>
          <label
            htmlFor="sidebar-role-select"
            className="block text-xs font-medium text-slate-400 mb-1"
          >
            Access Role
          </label>
          <select
            id="sidebar-role-select"
            value={activeRole}
            onChange={(e) => setActiveRole(e.target.value as UserRole)}
            className="w-full rounded-md border border-slate-700 bg-[#16253D] px-2.5 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
          >
            {(Object.keys(ROLE_LABELS) as UserRole[]).map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
        </div>
        {user ? (
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-white">
                {user.displayName || 'Signed-in Planner'}
              </p>
              <p className="truncate text-xs text-slate-400">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={() => void signOutUser()}
              aria-label="Sign out"
              className="rounded-md border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-slate-700 bg-[#16253D] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1D3252] transition-colors"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>Sign in to Sync Workspace</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F5F7FA] text-[#172033]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-64">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-64 max-w-[85vw]">{renderSidebarContent()}</div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        {/* Steady Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="font-semibold text-[#172033] truncate">
                {ROUTE_TITLES[route]}
              </span>
              {workspace.factory.isSampleData && (
                <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
                  · Sample Data ({isDemoMode ? 'Local Demo' : 'Synced'})
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Working Global Quick Search */}
            <div className="relative hidden md:block w-60">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
                placeholder="Search orders or machines..."
                aria-label="Search orders or machines"
                className="w-full rounded-md border border-slate-200 bg-[#F8FAFC] py-1.5 pl-8 pr-3 text-xs text-[#172033] placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:outline-none"
              />
              {searchFocused && searchResults && (
                <div className="absolute right-0 mt-1 w-80 rounded-md border border-slate-200 bg-white p-2 shadow-sm z-40">
                  {searchResults.matchedOrders.length === 0 &&
                  searchResults.matchedMachines.length === 0 ? (
                    <p className="px-2 py-2 text-xs text-slate-500">
                      No matching orders or machines found.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {searchResults.matchedOrders.length > 0 && (
                        <div>
                          <p className="px-2 py-1 text-xs font-medium text-slate-500">Orders</p>
                          {searchResults.matchedOrders.map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              onClick={() => {
                                navigate('/orders');
                                setSearchFocused(false);
                              }}
                              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-slate-50"
                            >
                              <span className="font-mono font-medium text-[#172033]">
                                {o.orderNumber}
                              </span>
                              <span className="truncate pl-2 text-slate-500">
                                {o.customerName}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.matchedMachines.length > 0 && (
                        <div>
                          <p className="px-2 py-1 text-xs font-medium text-slate-500">Machines</p>
                          {searchResults.matchedMachines.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                navigate('/factory');
                                setSearchFocused(false);
                              }}
                              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-slate-50"
                            >
                              <span className="font-mono font-medium text-[#172033]">
                                {m.machineCode}
                              </span>
                              <span className="truncate pl-2 text-slate-500">
                                {m.machineName}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <span className="hidden xl:inline text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
              {formattedDate}
            </span>

            {/* Notification Center (Grounded in real scheduler alerts) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Open schedule alerts"
                className="relative flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Bell className="h-3.5 w-3.5 text-slate-500" />
                <span className="tabular-nums">{alertCount}</span>
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-1.5 w-96 max-w-[90vw] rounded-md border border-slate-200 bg-white p-3 shadow-sm z-40">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-semibold text-[#172033]">
                      Active Schedule Alerts
                    </span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      aria-label="Close alerts"
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2 max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {baselineSchedule.insights.length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-500">
                        No active operational alerts in the current schedule.
                      </p>
                    ) : (
                      baselineSchedule.insights.map((ins) => (
                        <div key={ins.id} className="py-2.5 text-xs">
                          <div className="flex items-center gap-1.5 font-medium">
                            <AlertTriangle
                              className={`h-3.5 w-3.5 shrink-0 ${
                                ins.severity === 'CRITICAL'
                                  ? 'text-[#B91C1C]'
                                  : 'text-[#B45309]'
                              }`}
                            />
                            <span
                              className={
                                ins.severity === 'CRITICAL'
                                  ? 'text-[#B91C1C]'
                                  : 'text-[#B45309]'
                              }
                            >
                              {ins.category.replace('_', ' ')}
                            </span>
                          </div>
                          <p className="mt-1 text-slate-600 leading-relaxed">{ins.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              aria-label="Open factory settings"
              className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-6">
          <div className="mx-auto max-w-[1360px]">{children}</div>
        </main>
      </div>

      {/* Steady Toast Notifications */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[92vw]"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className="flex items-start justify-between gap-3 rounded-md border border-slate-200 bg-white px-3.5 py-2.5 shadow-sm"
            >
              <div className="min-w-0 text-xs">
                <p
                  className={`font-semibold ${
                    t.tone === 'error'
                      ? 'text-[#B91C1C]'
                      : t.tone === 'warning'
                        ? 'text-[#B45309]'
                        : t.tone === 'success'
                          ? 'text-[#15803D]'
                          : 'text-[#172033]'
                  }`}
                >
                  {t.title}
                </p>
                {t.detail && <p className="mt-0.5 text-slate-600">{t.detail}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss notification"
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, description, confirmLabel, destructive, onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <h3 id="confirm-dialog-title" className="text-base font-semibold text-[#172033]">
          {title}
        </h3>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">{description}</p>
        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-md px-3.5 py-2 text-xs font-medium text-white ${
              destructive
                ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                : 'bg-[#1E3A5F] hover:bg-[#152B47]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
