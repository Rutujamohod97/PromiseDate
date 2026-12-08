import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  clearLocalDemoWorkspace,
  deleteScenarioFromFirestore,
  ensureUserProfileInFirestore,
  loadLocalDemoWorkspace,
  loadUserWorkspaceFromFirestore,
  saveLocalDemoWorkspace,
  saveScenarioToFirestore,
  saveUserWorkspaceToFirestore,
} from '../lib/persistence/workspaceStore';
import { createDemoFactoryWorkspace, getDemoAnchorTimeMs } from '../lib/seed/demoFactory';
import { generateProductionSchedule } from '../lib/scheduler/engine';
import type {
  CustomerOrder,
  Factory,
  FactoryWorkspaceState,
  Machine,
  MaintenanceWindow,
  Material,
  ObjectiveWeights,
  OperationStatus,
  OrderMaterialRequirement,
  Product,
  RecoveryStrategyType,
  RouteOperation,
  RouteOperationMachine,
  ScheduleRunResult,
  Shift,
  SimulationScenario,
  UserRole,
} from '../types/domain';

export type AppRoute =
  | '/dashboard'
  | '/orders'
  | '/promisedate'
  | '/production'
  | '/factory'
  | '/disruptionos'
  | '/scenarios'
  | '/analytics'
  | '/settings';

export type Permission =
  | 'CONFIGURE_FACTORY'
  | 'MANAGE_RESOURCES'
  | 'MANAGE_ORDERS'
  | 'RUN_SCHEDULER'
  | 'RUN_SIMULATION'
  | 'APPLY_RECOVERY'
  | 'UPDATE_SHOPFLOOR_OP'
  | 'REPORT_MACHINE_ISSUE';

const ROLE_PERMISSIONS: Record<UserRole, Set<Permission>> = {
  OWNER_ADMIN: new Set([
    'CONFIGURE_FACTORY',
    'MANAGE_RESOURCES',
    'MANAGE_ORDERS',
    'RUN_SCHEDULER',
    'RUN_SIMULATION',
    'APPLY_RECOVERY',
    'UPDATE_SHOPFLOOR_OP',
    'REPORT_MACHINE_ISSUE',
  ]),
  PRODUCTION_PLANNER: new Set([
    'MANAGE_ORDERS',
    'RUN_SCHEDULER',
    'RUN_SIMULATION',
    'APPLY_RECOVERY',
  ]),
  OPERATOR: new Set(['UPDATE_SHOPFLOOR_OP', 'REPORT_MACHINE_ISSUE']),
  VIEWER: new Set([]),
};

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}

function normalizePath(pathname: string): AppRoute {
  if (pathname.startsWith('/orders')) return '/orders';
  if (pathname.startsWith('/promisedate')) return '/promisedate';
  if (pathname.startsWith('/production')) return '/production';
  if (pathname.startsWith('/factory')) return '/factory';
  if (pathname.startsWith('/disruptionos')) return '/disruptionos';
  if (pathname.startsWith('/scenarios')) return '/scenarios';
  if (pathname.startsWith('/analytics')) return '/analytics';
  if (pathname.startsWith('/settings')) return '/settings';
  return '/dashboard';
}

interface WorkspaceContextValue {
  route: AppRoute;
  navigate: (to: AppRoute) => void;
  workspace: FactoryWorkspaceState;
  baselineSchedule: ScheduleRunResult;
  anchorTimeMs: number;
  user: User | null;
  authReady: boolean;
  isDemoMode: boolean;
  activeRole: UserRole;
  setActiveRole: (role: UserRole) => void;
  can: (permission: Permission) => boolean;
  globalSearch: string;
  setGlobalSearch: (q: string) => void;
  selectedScenarioId: string | null;
  setSelectedScenarioId: (id: string | null) => void;
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  isSyncing: boolean;
  // Auth
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  // Schedule & Workspace Mutations
  regenerateSchedule: () => void;
  createOrder: (
    order: Omit<CustomerOrder, 'id' | 'factoryId' | 'createdAt' | 'updatedAt'>,
    materialReqs?: Omit<OrderMaterialRequirement, 'id' | 'orderId' | 'createdAt'>[],
  ) => CustomerOrder | null;
  updateOrder: (
    orderId: string,
    patch: Partial<CustomerOrder>,
    materialReqs?: Omit<OrderMaterialRequirement, 'id' | 'orderId' | 'createdAt'>[],
  ) => void;
  deleteOrder: (orderId: string) => void;
  updateOperationStatus: (
    orderId: string,
    routeOperationId: string,
    status: OperationStatus,
  ) => void;
  addMachine: (
    machine: Omit<Machine, 'id' | 'factoryId' | 'createdAt' | 'updatedAt'>,
    shiftIds: string[],
  ) => void;
  updateMachine: (machineId: string, patch: Partial<Machine>, shiftIds?: string[]) => void;
  addShift: (shift: Omit<Shift, 'id' | 'factoryId' | 'createdAt'>) => void;
  updateShift: (shiftId: string, patch: Partial<Shift>) => void;
  addMaintenanceWindow: (window: Omit<MaintenanceWindow, 'id' | 'factoryId'>) => void;
  deleteMaintenanceWindow: (windowId: string) => void;
  addProduct: (product: Omit<Product, 'id' | 'factoryId' | 'createdAt'>) => void;
  saveRouteOperations: (
    productId: string,
    operations: RouteOperation[],
    machineMappings: RouteOperationMachine[],
  ) => void;
  addMaterial: (material: Omit<Material, 'id' | 'factoryId' | 'createdAt'>) => void;
  updateMaterial: (materialId: string, patch: Partial<Material>) => void;
  saveScenario: (scenario: SimulationScenario) => void;
  deleteScenario: (scenarioId: string) => void;
  selectScenarioStrategy: (scenarioId: string, strategy: RecoveryStrategyType) => void;
  applyApprovedScenario: (scenarioId: string, strategy: RecoveryStrategyType) => void;
  updateFactorySettings: (patch: Partial<Factory>, weights?: ObjectiveWeights) => void;
  resetDemoWorkspace: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [route, setRoute] = useState<AppRoute>(() => normalizePath(window.location.pathname));
  const [anchorTimeMs, setAnchorTimeMs] = useState<number>(() => getDemoAnchorTimeMs());
  const [workspace, setWorkspace] = useState<FactoryWorkspaceState>(() => {
    const saved = loadLocalDemoWorkspace();
    return saved ?? createDemoFactoryWorkspace();
  });
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeRole, setActiveRole] = useState<UserRole>('OWNER_ADMIN');
  const [globalSearch, setGlobalSearch] = useState('');
  const [selectedScenarioId, setSelectedScenarioId] = useState<string | null>(
    () => workspace.scenarios[0]?.id ?? null,
  );
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [scheduleNonce, setScheduleNonce] = useState(1);

  const saveTimeoutRef = useRef<number | null>(null);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const navigate = useCallback((to: AppRoute) => {
    if (window.location.pathname !== to) {
      window.history.pushState({}, '', to);
    }
    setRoute(to);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(normalizePath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser && firebaseUser.emailVerified) {
        setIsSyncing(true);
        try {
          await ensureUserProfileInFirestore();
          const remoteWs = await loadUserWorkspaceFromFirestore(firebaseUser.uid);
          if (remoteWs) {
            setWorkspace(remoteWs);
            setSelectedScenarioId(remoteWs.scenarios[0]?.id ?? null);
          } else {
            // Seed an initial workspace for the signed-in user once
            const fresh = createDemoFactoryWorkspace();
            fresh.factory.isSampleData = true;
            setWorkspace(fresh);
            await saveUserWorkspaceToFirestore(fresh);
            for (const scen of fresh.scenarios) {
              await saveScenarioToFirestore(scen);
            }
          }
        } catch (err) {
          console.error('Failed to sync Firestore workspace:', err);
        } finally {
          setIsSyncing(false);
        }
      }
    });
    return unsubscribe;
  }, []);

  // Persist workspace mutations (debounced for Firestore quota efficiency; immediate for local demo)
  const persistWorkspace = useCallback(
    (next: FactoryWorkspaceState) => {
      if (user && user.emailVerified) {
        if (saveTimeoutRef.current) {
          window.clearTimeout(saveTimeoutRef.current);
        }
        saveTimeoutRef.current = window.setTimeout(async () => {
          setIsSyncing(true);
          try {
            await saveUserWorkspaceToFirestore(next);
          } catch (err) {
            console.error('Firestore workspace save failed:', err);
          } finally {
            setIsSyncing(false);
          }
        }, 1200);
      } else {
        saveLocalDemoWorkspace(next);
      }
    },
    [user],
  );

  const commitWorkspace = useCallback(
    (updater: (prev: FactoryWorkspaceState) => FactoryWorkspaceState) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        persistWorkspace(next);
        return next;
      });
    },
    [persistWorkspace],
  );

  const can = useCallback(
    (permission: Permission) => ROLE_PERMISSIONS[activeRole].has(permission),
    [activeRole],
  );

  const requirePerm = useCallback(
    (permission: Permission, actionLabel: string): boolean => {
      if (!ROLE_PERMISSIONS[activeRole].has(permission)) {
        pushToast({
          tone: 'error',
          title: 'Permission restricted',
          detail: `Role "${activeRole.replace('_', ' ')}" is not authorized to ${actionLabel}.`,
        });
        return false;
      }
      return true;
    },
    [activeRole, pushToast],
  );

  // Deterministic live baseline schedule calculation
  const baselineSchedule = useMemo(() => {
    return generateProductionSchedule({
      runId: `baseline-run-${scheduleNonce}`,
      runType: 'BASELINE',
      anchorTimeMs,
      factory: workspace.factory,
      shifts: workspace.shifts,
      machines: workspace.machines,
      machineShiftAssignments: workspace.machineShiftAssignments,
      maintenanceWindows: workspace.maintenanceWindows,
      products: workspace.products,
      routes: workspace.routes,
      routeOperations: workspace.routeOperations,
      routeOperationMachines: workspace.routeOperationMachines,
      materials: workspace.materials,
      orders: workspace.orders,
      orderMaterialRequirements: workspace.orderMaterialRequirements,
      fixedOperations: workspace.fixedOperations,
    });
  }, [workspace, anchorTimeMs, scheduleNonce]);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleAuthProvider);
      pushToast({
        tone: 'success',
        title: 'Signed in with Google',
        detail: 'Workspace changes will now sync to cloud storage.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Sign-in cancelled or failed',
        detail: err instanceof Error ? err.message : 'Unable to complete Google sign-in.',
      });
    }
  }, [pushToast]);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    const local = loadLocalDemoWorkspace() ?? createDemoFactoryWorkspace();
    setWorkspace(local);
    setSelectedScenarioId(local.scenarios[0]?.id ?? null);
    pushToast({
      tone: 'info',
      title: 'Signed out',
      detail: 'Returned to isolated sample demonstration workspace.',
    });
  }, [pushToast]);

  const regenerateSchedule = useCallback(() => {
    if (!requirePerm('RUN_SCHEDULER', 'generate production schedules')) return;
    setScheduleNonce((n) => n + 1);
    commitWorkspace((prev) => ({
      ...prev,
      lastGeneratedAt: new Date().toISOString(),
    }));
    pushToast({
      tone: 'success',
      title: 'Production schedule regenerated',
      detail: 'Finite-capacity machine allocations and delivery dates recalculated.',
    });
  }, [requirePerm, commitWorkspace, pushToast]);

  const createOrder = useCallback(
    (
      orderInput: Omit<CustomerOrder, 'id' | 'factoryId' | 'createdAt' | 'updatedAt'>,
      materialReqs: Omit<OrderMaterialRequirement, 'id' | 'orderId' | 'createdAt'>[] = [],
    ): CustomerOrder | null => {
      if (!requirePerm('MANAGE_ORDERS', 'create customer orders')) return null;
      const nowIso = new Date().toISOString();
      const newOrder: CustomerOrder = {
        ...orderInput,
        id: `ord-${Date.now().toString(36)}`,
        factoryId: workspace.factory.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const newReqs: OrderMaterialRequirement[] = materialReqs.map((r, i) => ({
        ...r,
        id: `omr-${Date.now().toString(36)}-${i}`,
        orderId: newOrder.id,
        createdAt: nowIso,
      }));
      commitWorkspace((prev) => ({
        ...prev,
        orders: [newOrder, ...prev.orders],
        orderMaterialRequirements: [...prev.orderMaterialRequirements, ...newReqs],
      }));
      pushToast({
        tone: 'success',
        title: `Order ${newOrder.orderNumber} created`,
        detail: `${newOrder.customerName} · ${newOrder.quantity} units`,
      });
      return newOrder;
    },
    [requirePerm, workspace.factory.id, commitWorkspace, pushToast],
  );

  const updateOrder = useCallback(
    (
      orderId: string,
      patch: Partial<CustomerOrder>,
      materialReqs?: Omit<OrderMaterialRequirement, 'id' | 'orderId' | 'createdAt'>[],
    ) => {
      if (!requirePerm('MANAGE_ORDERS', 'modify customer orders')) return;
      const nowIso = new Date().toISOString();
      commitWorkspace((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId ? { ...o, ...patch, updatedAt: nowIso } : o,
        ),
        orderMaterialRequirements:
          materialReqs !== undefined
            ? [
                ...prev.orderMaterialRequirements.filter((r) => r.orderId !== orderId),
                ...materialReqs.map((r, i) => ({
                  ...r,
                  id: `omr-${Date.now().toString(36)}-${i}`,
                  orderId,
                  createdAt: nowIso,
                })),
              ]
            : prev.orderMaterialRequirements,
      }));
      pushToast({ tone: 'success', title: 'Order updated' });
    },
    [requirePerm, commitWorkspace, pushToast],
  );

  const deleteOrder = useCallback(
    (orderId: string) => {
      if (!requirePerm('MANAGE_ORDERS', 'delete customer orders')) return;
      commitWorkspace((prev) => ({
        ...prev,
        orders: prev.orders.filter((o) => o.id !== orderId),
        orderMaterialRequirements: prev.orderMaterialRequirements.filter(
          (r) => r.orderId !== orderId,
        ),
        fixedOperations: prev.fixedOperations.filter((op) => op.orderId !== orderId),
      }));
      pushToast({ tone: 'info', title: 'Order removed' });
    },
    [requirePerm, commitWorkspace, pushToast],
  );

  const updateOperationStatus = useCallback(
    (orderId: string, routeOperationId: string, status: OperationStatus) => {
      if (
        !ROLE_PERMISSIONS[activeRole].has('UPDATE_SHOPFLOOR_OP') &&
        !ROLE_PERMISSIONS[activeRole].has('RUN_SCHEDULER')
      ) {
        pushToast({
          tone: 'error',
          title: 'Permission restricted',
          detail: 'Viewers cannot update shop-floor operation status.',
        });
        return;
      }

      const op = baselineSchedule.operations.find(
        (o) => o.orderId === orderId && o.routeOperationId === routeOperationId,
      );
      if (!op || !op.machineId || !op.startAt || !op.endAt) return;

      commitWorkspace((prev) => {
        const without = prev.fixedOperations.filter(
          (f) => !(f.orderId === orderId && f.routeOperationId === routeOperationId),
        );
        if (status === 'COMPLETED' || status === 'IN_PROGRESS') {
          without.push({
            ...op,
            status,
            isFrozen: true,
          });
        }
        return {
          ...prev,
          fixedOperations: without,
        };
      });
      pushToast({
        tone: 'success',
        title: `${op.operationCode} marked ${status.replace('_', ' ')}`,
        detail:
          status === 'COMPLETED'
            ? 'Locked against rescheduling and disruption recovery.'
            : 'Operation reservation updated.',
      });
    },
    [activeRole, baselineSchedule.operations, commitWorkspace, pushToast],
  );

  const addMachine = useCallback(
    (
      machineInput: Omit<Machine, 'id' | 'factoryId' | 'createdAt' | 'updatedAt'>,
      shiftIds: string[],
    ) => {
      if (!requirePerm('MANAGE_RESOURCES', 'add factory machines')) return;
      const nowIso = new Date().toISOString();
      const id = `mach-${Date.now().toString(36)}`;
      const newMachine: Machine = {
        ...machineInput,
        id,
        factoryId: workspace.factory.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const newAssignments = shiftIds.map((shiftId) => ({
        id: `msa-${id}-${shiftId}`,
        machineId: id,
        shiftId,
        createdAt: nowIso,
      }));
      commitWorkspace((prev) => ({
        ...prev,
        machines: [...prev.machines, newMachine],
        machineShiftAssignments: [...prev.machineShiftAssignments, ...newAssignments],
      }));
      pushToast({ tone: 'success', title: `Machine ${newMachine.machineCode} added` });
    },
    [requirePerm, workspace.factory.id, commitWorkspace, pushToast],
  );

  const updateMachine = useCallback(
    (machineId: string, patch: Partial<Machine>, shiftIds?: string[]) => {
      const isOperatorReport =
        activeRole === 'OPERATOR' &&
        Object.keys(patch).every((k) => k === 'status') &&
        shiftIds === undefined;

      if (!isOperatorReport && !requirePerm('MANAGE_RESOURCES', 'edit machine configurations')) {
        return;
      }
      const nowIso = new Date().toISOString();
      commitWorkspace((prev) => ({
        ...prev,
        machines: prev.machines.map((m) =>
          m.id === machineId ? { ...m, ...patch, updatedAt: nowIso } : m,
        ),
        machineShiftAssignments:
          shiftIds !== undefined
            ? [
                ...prev.machineShiftAssignments.filter((a) => a.machineId !== machineId),
                ...shiftIds.map((shiftId) => ({
                  id: `msa-${machineId}-${shiftId}`,
                  machineId,
                  shiftId,
                  createdAt: nowIso,
                })),
              ]
            : prev.machineShiftAssignments,
      }));
      pushToast({ tone: 'success', title: 'Machine updated' });
    },
    [activeRole, requirePerm, commitWorkspace, pushToast],
  );

  const addShift = useCallback(
    (shiftInput: Omit<Shift, 'id' | 'factoryId' | 'createdAt'>) => {
      if (!requirePerm('MANAGE_RESOURCES', 'create production shifts')) return;
      const nowIso = new Date().toISOString();
      const newShift: Shift = {
        ...shiftInput,
        id: `shift-${Date.now().toString(36)}`,
        factoryId: workspace.factory.id,
        createdAt: nowIso,
      };
      commitWorkspace((prev) => ({ ...prev, shifts: [...prev.shifts, newShift] }));
      pushToast({ tone: 'success', title: `Shift "${newShift.name}" created` });
    },
    [requirePerm, workspace.factory.id, commitWorkspace, pushToast],
  );

  const updateShift = useCallback(
    (shiftId: string, patch: Partial<Shift>) => {
      if (!requirePerm('MANAGE_RESOURCES', 'edit production shifts')) return;
      commitWorkspace((prev) => ({
        ...prev,
        shifts: prev.shifts.map((s) => (s.id === shiftId ? { ...s, ...patch } : s)),
      }));
      pushToast({ tone: 'success', title: 'Shift schedule updated' });
    },
    [requirePerm, commitWorkspace, pushToast],
  );

  const addMaintenanceWindow = useCallback(
    (windowInput: Omit<MaintenanceWindow, 'id' | 'factoryId'>) => {
      const canReport =
        ROLE_PERMISSIONS[activeRole].has('MANAGE_RESOURCES') ||
        ROLE_PERMISSIONS[activeRole].has('REPORT_MACHINE_ISSUE');
      if (!canReport) {
        pushToast({
          tone: 'error',
          title: 'Permission restricted',
          detail: 'Current role cannot schedule maintenance or report machine downtime.',
        });
        return;
      }
      const mw: MaintenanceWindow = {
        ...windowInput,
        id: `mw-${Date.now().toString(36)}`,
        factoryId: workspace.factory.id,
      };
      commitWorkspace((prev) => ({
        ...prev,
        maintenanceWindows: [...prev.maintenanceWindows, mw],
      }));
      pushToast({ tone: 'success', title: 'Maintenance / downtime window recorded' });
    },
    [activeRole, workspace.factory.id, commitWorkspace, pushToast],
  );

  const deleteMaintenanceWindow = useCallback(
    (windowId: string) => {
      if (!requirePerm('MANAGE_RESOURCES', 'remove maintenance windows')) return;
      commitWorkspace((prev) => ({
        ...prev,
        maintenanceWindows: prev.maintenanceWindows.filter((mw) => mw.id !== windowId),
      }));
      pushToast({ tone: 'info', title: 'Maintenance window removed' });
    },
    [requirePerm, commitWorkspace, pushToast],
  );

  const addProduct = useCallback(
    (productInput: Omit<Product, 'id' | 'factoryId' | 'createdAt'>) => {
      if (!requirePerm('MANAGE_RESOURCES', 'create products')) return;
      const nowIso = new Date().toISOString();
      const prodId = `prod-${Date.now().toString(36)}`;
      const routeId = `route-${prodId}-v1`;
      const newProd: Product = {
        ...productInput,
        id: prodId,
        factoryId: workspace.factory.id,
        createdAt: nowIso,
      };
      commitWorkspace((prev) => ({
        ...prev,
        products: [...prev.products, newProd],
        routes: [
          ...prev.routes,
          {
            id: routeId,
            productId: prodId,
            routeName: `${newProd.sku} Standard Route`,
            version: 1,
            isActive: true,
            createdAt: nowIso,
          },
        ],
      }));
      pushToast({ tone: 'success', title: `Product ${newProd.sku} added` });
    },
    [requirePerm, workspace.factory.id, commitWorkspace, pushToast],
  );

  const saveRouteOperations = useCallback(
    (
      productId: string,
      operations: RouteOperation[],
      machineMappings: RouteOperationMachine[],
    ) => {
      if (!requirePerm('MANAGE_RESOURCES', 'modify production routes')) return;
      const route = workspace.routes.find((r) => r.productId === productId && r.isActive);
      if (!route) return;
      const existingOpIds = new Set(
        workspace.routeOperations.filter((o) => o.routeId === route.id).map((o) => o.id),
      );
      commitWorkspace((prev) => ({
        ...prev,
        routeOperations: [
          ...prev.routeOperations.filter((o) => o.routeId !== route.id),
          ...operations,
        ],
        routeOperationMachines: [
          ...prev.routeOperationMachines.filter((m) => !existingOpIds.has(m.routeOperationId)),
          ...machineMappings,
        ],
      }));
      pushToast({ tone: 'success', title: 'Production routing saved' });
    },
    [requirePerm, workspace.routes, workspace.routeOperations, commitWorkspace, pushToast],
  );

  const addMaterial = useCallback(
    (materialInput: Omit<Material, 'id' | 'factoryId' | 'createdAt'>) => {
      if (!requirePerm('MANAGE_RESOURCES', 'add raw materials')) return;
      const newMat: Material = {
        ...materialInput,
        id: `mat-${Date.now().toString(36)}`,
        factoryId: workspace.factory.id,
        createdAt: new Date().toISOString(),
      };
      commitWorkspace((prev) => ({ ...prev, materials: [...prev.materials, newMat] }));
      pushToast({ tone: 'success', title: `Material ${newMat.materialCode} added` });
    },
    [requirePerm, workspace.factory.id, commitWorkspace, pushToast],
  );

  const updateMaterial = useCallback(
    (materialId: string, patch: Partial<Material>) => {
      if (!requirePerm('MANAGE_RESOURCES', 'update material inventory')) return;
      commitWorkspace((prev) => ({
        ...prev,
        materials: prev.materials.map((m) => (m.id === materialId ? { ...m, ...patch } : m)),
      }));
      pushToast({ tone: 'success', title: 'Material stock updated' });
    },
    [requirePerm, commitWorkspace, pushToast],
  );

  const saveScenario = useCallback(
    (scenario: SimulationScenario) => {
      if (!requirePerm('RUN_SIMULATION', 'save disruption scenarios')) return;
      commitWorkspace((prev) => {
        const exists = prev.scenarios.some((s) => s.id === scenario.id);
        return {
          ...prev,
          scenarios: exists
            ? prev.scenarios.map((s) => (s.id === scenario.id ? scenario : s))
            : [scenario, ...prev.scenarios],
        };
      });
      setSelectedScenarioId(scenario.id);
      if (user && user.emailVerified) {
        void saveScenarioToFirestore(scenario);
      }
      pushToast({
        tone: 'success',
        title: 'Scenario saved',
        detail: `"${scenario.scenarioName}" preserved without modifying the baseline plan.`,
      });
    },
    [requirePerm, commitWorkspace, user, pushToast],
  );

  const deleteScenario = useCallback(
    (scenarioId: string) => {
      if (!requirePerm('RUN_SIMULATION', 'delete disruption scenarios')) return;
      commitWorkspace((prev) => {
        const remaining = prev.scenarios.filter((s) => s.id !== scenarioId);
        if (selectedScenarioId === scenarioId) {
          setSelectedScenarioId(remaining[0]?.id ?? null);
        }
        return { ...prev, scenarios: remaining };
      });
      if (user && user.emailVerified) {
        void deleteScenarioFromFirestore(scenarioId);
      }
      pushToast({ tone: 'info', title: 'Scenario removed' });
    },
    [requirePerm, commitWorkspace, selectedScenarioId, user, pushToast],
  );

  const selectScenarioStrategy = useCallback(
    (scenarioId: string, strategy: RecoveryStrategyType) => {
      if (!requirePerm('RUN_SIMULATION', 'select recovery strategies')) return;
      commitWorkspace((prev) => ({
        ...prev,
        scenarios: prev.scenarios.map((s) =>
          s.id === scenarioId ? { ...s, selectedRecoveryStrategy: strategy } : s,
        ),
      }));
    },
    [requirePerm, commitWorkspace],
  );

  const applyApprovedScenario = useCallback(
    (scenarioId: string, strategy: RecoveryStrategyType) => {
      if (!requirePerm('APPLY_RECOVERY', 'apply an approved recovery plan to the live baseline')) {
        return;
      }
      const scen = workspace.scenarios.find((s) => s.id === scenarioId);
      if (!scen) return;
      const cand = scen.candidates.find((c) => c.strategy === strategy);
      if (!cand) return;

      const nowIso = new Date().toISOString();
      commitWorkspace((prev) => {
        // Apply disruption maintenance/downtime windows and any priority overrides / urgent orders explicitly
        const addedMaint: MaintenanceWindow[] = scen.events
          .filter(
            (ev) =>
              (ev.disruptionType === 'MACHINE_BREAKDOWN' ||
                ev.disruptionType === 'MACHINE_MAINTENANCE') &&
              ev.affectedMachineId,
          )
          .map((ev) => ({
            id: `applied-mw-${ev.id}`,
            factoryId: prev.factory.id,
            machineId: ev.affectedMachineId!,
            title: `[Applied Recovery] ${ev.description}`,
            startAt: ev.startAt,
            endAt: ev.endAt,
            type: ev.disruptionType === 'MACHINE_MAINTENANCE' ? 'MAINTENANCE' : 'DOWNTIME',
          }));

        const prioMap = new Map(cand.priorityOverrides.map((p) => [p.orderId, p.newPriority]));
        const updatedOrders = prev.orders.map((o) =>
          prioMap.has(o.id) ? { ...o, priority: prioMap.get(o.id)!, updatedAt: nowIso } : o,
        );

        const urgentOrders: CustomerOrder[] = scen.events
          .filter((ev) => ev.disruptionType === 'URGENT_ORDER' && ev.urgentOrder)
          .map((ev) => ({
            id: `applied-ord-${ev.id}`,
            factoryId: prev.factory.id,
            orderNumber: ev.urgentOrder!.orderNumber,
            customerName: ev.urgentOrder!.customerName,
            productId: ev.urgentOrder!.productId,
            quantity: ev.urgentOrder!.quantity,
            orderDate: nowIso,
            requestedDueAt: ev.urgentOrder!.requestedDueAt,
            priority: ev.urgentOrder!.priority,
            status: 'CONFIRMED',
            notes: `Applied from scenario "${scen.scenarioName}"`,
            createdAt: nowIso,
            updatedAt: nowIso,
          }));

        const updatedScenarios = prev.scenarios.map((s) =>
          s.id === scenarioId
            ? {
                ...s,
                status: 'APPLIED' as const,
                selectedRecoveryStrategy: strategy,
                appliedAt: nowIso,
              }
            : s,
        );

        return {
          ...prev,
          maintenanceWindows: [...prev.maintenanceWindows, ...addedMaint],
          orders: [...urgentOrders, ...updatedOrders],
          scenarios: updatedScenarios,
          lastGeneratedAt: nowIso,
        };
      });

      const appliedScen = {
        ...scen,
        status: 'APPLIED' as const,
        selectedRecoveryStrategy: strategy,
        appliedAt: nowIso,
      };
      if (user && user.emailVerified) {
        void saveScenarioToFirestore(appliedScen);
      }

      pushToast({
        tone: 'success',
        title: `Recovery plan applied (${cand.label})`,
        detail: 'Live factory baseline updated with approved recovery interventions.',
      });
    },
    [requirePerm, workspace.scenarios, commitWorkspace, user, pushToast],
  );

  const updateFactorySettings = useCallback(
    (patch: Partial<Factory>, weights?: ObjectiveWeights) => {
      if (!requirePerm('CONFIGURE_FACTORY', 'modify factory settings')) return;
      commitWorkspace((prev) => ({
        ...prev,
        factory: {
          ...prev.factory,
          ...patch,
          updatedAt: new Date().toISOString(),
        },
        objectiveWeights: weights ?? prev.objectiveWeights,
      }));
      pushToast({ tone: 'success', title: 'Factory configuration saved' });
    },
    [requirePerm, commitWorkspace, pushToast],
  );

  const resetDemoWorkspace = useCallback(() => {
    clearLocalDemoWorkspace();
    const freshAnchor = getDemoAnchorTimeMs();
    setAnchorTimeMs(freshAnchor);
    const fresh = createDemoFactoryWorkspace();
    setWorkspace(fresh);
    setSelectedScenarioId(fresh.scenarios[0]?.id ?? null);
    persistWorkspace(fresh);
    pushToast({
      tone: 'info',
      title: 'Demonstration workspace reset',
      detail: 'Restored Apex Precision Manufacturing sample dataset.',
    });
  }, [persistWorkspace, pushToast]);

  const value: WorkspaceContextValue = {
    route,
    navigate,
    workspace,
    baselineSchedule,
    anchorTimeMs,
    user,
    authReady,
    isDemoMode: !user,
    activeRole,
    setActiveRole,
    can,
    globalSearch,
    setGlobalSearch,
    selectedScenarioId,
    setSelectedScenarioId,
    toasts,
    pushToast,
    dismissToast,
    isSyncing,
    signInWithGoogle,
    signOutUser,
    regenerateSchedule,
    createOrder,
    updateOrder,
    deleteOrder,
    updateOperationStatus,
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
    saveScenario,
    deleteScenario,
    selectScenarioStrategy,
    applyApprovedScenario,
    updateFactorySettings,
    resetDemoWorkspace,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
