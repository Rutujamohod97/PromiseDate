import React, { useState } from 'react';
import { Check, LogIn, LogOut, RotateCcw, Save, Shield } from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { ConfirmDialog } from '../../components/Layout';
import type { ObjectiveWeights, UserRole } from '../../types/domain';

const ROLE_MATRIX: Array<{
  role: UserRole;
  label: string;
  configureFactory: boolean;
  manageResources: boolean;
  manageOrders: boolean;
  runScheduler: boolean;
  runSimulation: boolean;
  applyRecovery: boolean;
  shopFloorOp: boolean;
}> = [
  {
    role: 'OWNER_ADMIN',
    label: 'Owner / Admin',
    configureFactory: true,
    manageResources: true,
    manageOrders: true,
    runScheduler: true,
    runSimulation: true,
    applyRecovery: true,
    shopFloorOp: true,
  },
  {
    role: 'PRODUCTION_PLANNER',
    label: 'Production Planner',
    configureFactory: false,
    manageResources: false,
    manageOrders: true,
    runScheduler: true,
    runSimulation: true,
    applyRecovery: true,
    shopFloorOp: true,
  },
  {
    role: 'OPERATOR',
    label: 'Shop-Floor Operator',
    configureFactory: false,
    manageResources: false,
    manageOrders: false,
    runScheduler: false,
    runSimulation: false,
    applyRecovery: false,
    shopFloorOp: true,
  },
  {
    role: 'VIEWER',
    label: 'Read-Only Viewer',
    configureFactory: false,
    manageResources: false,
    manageOrders: false,
    runScheduler: false,
    runSimulation: false,
    applyRecovery: false,
    shopFloorOp: false,
  },
];

const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Tokyo',
  'Asia/Singapore',
];

const CURRENCY_OPTIONS = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'SGD'];

export const SettingsPage: React.FC = () => {
  const {
    workspace,
    can,
    activeRole,
    setActiveRole,
    user,
    isDemoMode,
    signInWithGoogle,
    signOutUser,
    updateFactorySettings,
    resetDemoWorkspace,
  } = useWorkspace();

  const [name, setName] = useState(workspace.factory.name);
  const [factoryCode, setFactoryCode] = useState(workspace.factory.factoryCode);
  const [address, setAddress] = useState(workspace.factory.address);
  const [timezone, setTimezone] = useState(workspace.factory.timezone);
  const [currency, setCurrency] = useState(workspace.factory.currency);
  const [planningHorizonDays, setPlanningHorizonDays] = useState(
    workspace.factory.planningHorizonDays,
  );
  const [riskBufferHours, setRiskBufferHours] = useState(workspace.factory.riskBufferHours);

  const [weights, setWeights] = useState<ObjectiveWeights>(workspace.objectiveWeights);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);

  const canConfigure = can('CONFIGURE_FACTORY');

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfigure) return;
    updateFactorySettings(
      {
        name: name.trim() || workspace.factory.name,
        factoryCode: factoryCode.trim() || workspace.factory.factoryCode,
        address: address.trim(),
        timezone,
        currency,
        planningHorizonDays: Math.max(7, Math.min(60, Number(planningHorizonDays) || 14)),
        riskBufferHours: Math.max(1, Math.min(72, Number(riskBufferHours) || 6)),
      },
      {
        unscheduledOperationPenalty: Math.max(100, Number(weights.unscheduledOperationPenalty) || 10000),
        weightedTardinessPenaltyPerHour: Math.max(1, Number(weights.weightedTardinessPenaltyPerHour) || 120),
        incrementalCostPenaltyPerThousand: Math.max(0, Number(weights.incrementalCostPenaltyPerThousand) || 25),
        scheduleChangePenaltyPerOp: Math.max(0, Number(weights.scheduleChangePenaltyPerOp) || 15),
      },
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            Factory Settings & Role Governance
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Configure facility timezone, planning horizon, recovery scoring weights, cloud sync, and
            role permissions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setResetDialogOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset Demo Dataset</span>
        </button>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Facility Configuration */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-[#172033]">Facility Profile & Horizon</h2>
            <p className="text-xs text-slate-500">
              All timestamps are stored in UTC and evaluated in the configured facility timezone.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Facility Name</span>
              <input
                type="text"
                disabled={!canConfigure}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[#172033] disabled:bg-slate-50 disabled:text-slate-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Facility Code</span>
              <input
                type="text"
                disabled={!canConfigure}
                value={factoryCode}
                onChange={(e) => setFactoryCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[#172033] disabled:bg-slate-50 disabled:text-slate-500"
              />
            </label>

            <label className="block space-y-1 sm:col-span-2">
              <span className="font-medium text-slate-700">Plant Location / Address</span>
              <input
                type="text"
                disabled={!canConfigure}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[#172033] disabled:bg-slate-50 disabled:text-slate-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Facility Timezone</span>
              <select
                disabled={!canConfigure}
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[#172033] disabled:bg-slate-50 disabled:text-slate-500"
              >
                {TIMEZONE_OPTIONS.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Reporting Currency</span>
              <select
                disabled={!canConfigure}
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[#172033] disabled:bg-slate-50 disabled:text-slate-500"
              >
                {CURRENCY_OPTIONS.map((cur) => (
                  <option key={cur} value={cur}>
                    {cur}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Planning Horizon (Days)</span>
              <input
                type="number"
                min={7}
                max={60}
                disabled={!canConfigure}
                value={planningHorizonDays}
                onChange={(e) => setPlanningHorizonDays(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums text-[#172033] disabled:bg-slate-50 disabled:text-slate-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">At-Risk Slack Buffer (Hours)</span>
              <input
                type="number"
                min={1}
                max={72}
                disabled={!canConfigure}
                value={riskBufferHours}
                onChange={(e) => setRiskBufferHours(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums text-[#172033] disabled:bg-slate-50 disabled:text-slate-500"
              />
            </label>
          </div>
        </section>

        {/* Recovery Objective Weights */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-[#172033]">
              DisruptionOS Objective Scoring Weights
            </h2>
            <p className="text-xs text-slate-500">
              Controls how recovery strategies trade off tardiness, cost, and schedule churn.
            </p>
          </div>

          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Unscheduled Operation Penalty</span>
              <input
                type="number"
                min={100}
                step={100}
                disabled={!canConfigure}
                value={weights.unscheduledOperationPenalty}
                onChange={(e) =>
                  setWeights({ ...weights, unscheduledOperationPenalty: Number(e.target.value) })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums text-[#172033] disabled:bg-slate-50"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">
                Weighted Tardiness Penalty (per weighted hour)
              </span>
              <input
                type="number"
                min={1}
                disabled={!canConfigure}
                value={weights.weightedTardinessPenaltyPerHour}
                onChange={(e) =>
                  setWeights({
                    ...weights,
                    weightedTardinessPenaltyPerHour: Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums text-[#172033] disabled:bg-slate-50"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">
                Incremental Cost Penalty (per 1,000 {currency})
              </span>
              <input
                type="number"
                min={0}
                disabled={!canConfigure}
                value={weights.incrementalCostPenaltyPerThousand}
                onChange={(e) =>
                  setWeights({
                    ...weights,
                    incrementalCostPenaltyPerThousand: Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums text-[#172033] disabled:bg-slate-50"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">
                Schedule Change Penalty (per moved operation)
              </span>
              <input
                type="number"
                min={0}
                disabled={!canConfigure}
                value={weights.scheduleChangePenaltyPerOp}
                onChange={(e) =>
                  setWeights({ ...weights, scheduleChangePenaltyPerOp: Number(e.target.value) })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums text-[#172033] disabled:bg-slate-50"
              />
            </label>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={!canConfigure}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#152B47] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save Facility & Scoring Settings</span>
            </button>
            {!canConfigure && (
              <p className="mt-1.5 text-[11px] text-slate-500">
                Switch to Owner / Admin role to modify facility settings.
              </p>
            )}
          </div>
        </section>
      </form>

      {/* Workspace Persistence & Cloud Sync */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-[#172033]">Account & Workspace Persistence</h2>
          <p className="text-xs text-slate-600">
            {isDemoMode
              ? 'Currently running in isolated local demonstration mode. Sign in with Google to save your factory workspace and scenarios to Firestore.'
              : `Signed in as ${user?.email}. All factory updates and scenarios sync automatically to cloud storage.`}
          </p>
        </div>

        {user ? (
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#152B47]"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>Sign in with Google</span>
          </button>
        )}
      </section>

      {/* Role-Based Access Matrix */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-slate-500" />
            <div>
              <h2 className="text-sm font-semibold text-[#172033]">Role-Based Access Control</h2>
              <p className="text-xs text-slate-500">
                Select an active role to verify permission boundaries across planning, simulation,
                and shop-floor workflows.
              </p>
            </div>
          </div>

          <select
            aria-label="Switch active role"
            value={activeRole}
            onChange={(e) => setActiveRole(e.target.value as UserRole)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#172033]"
          >
            {ROLE_MATRIX.map((r) => (
              <option key={r.role} value={r.role}>
                Active Role: {r.label}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-[#F8FAFC] text-slate-500">
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-3 py-2.5 font-medium text-center">Factory Config</th>
                <th className="px-3 py-2.5 font-medium text-center">Resources & Routes</th>
                <th className="px-3 py-2.5 font-medium text-center">Orders CRUD</th>
                <th className="px-3 py-2.5 font-medium text-center">Run Scheduler</th>
                <th className="px-3 py-2.5 font-medium text-center">Simulate Disruptions</th>
                <th className="px-3 py-2.5 font-medium text-center">Apply Recovery</th>
                <th className="px-3 py-2.5 font-medium text-center">Shop-Floor Ops</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ROLE_MATRIX.map((r) => (
                <tr
                  key={r.role}
                  className={activeRole === r.role ? 'bg-[#EEF2F7]' : 'hover:bg-slate-50'}
                >
                  <td className="px-4 py-2.5 font-semibold text-[#172033]">
                    {r.label}
                    {activeRole === r.role && (
                      <span className="ml-2 font-mono text-[11px] font-medium text-[#1E3A5F]">
                        (Active)
                      </span>
                    )}
                  </td>
                  {[
                    r.configureFactory,
                    r.manageResources,
                    r.manageOrders,
                    r.runScheduler,
                    r.runSimulation,
                    r.applyRecovery,
                    r.shopFloorOp,
                  ].map((allowed, idx) => (
                    <td key={idx} className="px-3 py-2.5 text-center">
                      {allowed ? (
                        <Check className="mx-auto h-3.5 w-3.5 text-[#15803D]" />
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={resetDialogOpen}
        title="Reset Demonstration Workspace?"
        description="This will restore the Apex Precision Manufacturing sample dataset (machines, shifts, products, 10 customer orders, and the pre-analyzed CNC-02 breakdown scenario)."
        confirmLabel="Restore Sample Data"
        destructive
        onCancel={() => setResetDialogOpen(false)}
        onConfirm={() => {
          resetDemoWorkspace();
          setResetDialogOpen(false);
        }}
      />
    </div>
  );
};
