export type UserRole =
  | 'OWNER_ADMIN'
  | 'PRODUCTION_PLANNER'
  | 'OPERATOR'
  | 'VIEWER';

export type MachineStatus =
  | 'AVAILABLE'
  | 'RUNNING'
  | 'MAINTENANCE'
  | 'DOWN'
  | 'INACTIVE';

export type OrderPriority = 1 | 2 | 3 | 4 | 5;

export type OrderStatus =
  | 'DRAFT'
  | 'CONFIRMED'
  | 'PLANNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'DELAYED'
  | 'CANCELLED';

export type OperationStatus =
  | 'UNSCHEDULED'
  | 'PLANNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'BLOCKED';

export type FeasibilityStatus =
  | 'ON_TIME'
  | 'AT_RISK'
  | 'LATE'
  | 'NO_CAPACITY';

export type PromiseDecision =
  | 'CAN_ACCEPT'
  | 'CAN_ACCEPT_WITH_RISK'
  | 'DEADLINE_CANNOT_BE_MET'
  | 'INSUFFICIENT_CAPACITY_DATA';

export type DisruptionType =
  | 'MACHINE_BREAKDOWN'
  | 'MACHINE_MAINTENANCE'
  | 'MATERIAL_DELAY'
  | 'SHIFT_SHORTAGE'
  | 'URGENT_ORDER';

export type DisruptionSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type RecoveryStrategyType =
  | 'BASELINE'
  | 'DISRUPTED'
  | 'ALTERNATIVE_MACHINE'
  | 'OVERTIME'
  | 'REPRIORITIZATION'
  | 'COMBINED';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface UserProfile {
  uid: string;
  organizationId: string;
  fullName: string;
  email: string;
  role: UserRole;
  isDemo?: boolean;
}

export interface Factory {
  id: string;
  organizationId: string;
  name: string;
  factoryCode: string;
  address: string;
  timezone: string;
  currency: string;
  planningHorizonDays: number;
  riskBufferHours: number;
  isSampleData: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShiftBreak {
  id: string;
  name: string;
  startMinute: number; // minutes from midnight (0-1439)
  endMinute: number; // minutes from midnight (0-1439, or >1440 if crossing midnight relative to shift start)
}

export interface Shift {
  id: string;
  factoryId: string;
  name: string;
  /** 0 = Sunday, 1 = Monday ... 6 = Saturday */
  weekdays: number[];
  startMinute: number; // 0-1439
  endMinute: number; // 0-1439; if endMinute <= startMinute, shift crosses midnight
  breaks: ShiftBreak[];
  isActive: boolean;
  createdAt: string;
}

export interface Machine {
  id: string;
  factoryId: string;
  machineCode: string;
  machineName: string;
  machineType: string;
  capabilities: string[];
  hourlyOperatingCost: number | null;
  overtimeCostPerHour: number | null;
  status: MachineStatus;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MachineShiftAssignment {
  id: string;
  machineId: string;
  shiftId: string;
  createdAt: string;
}

export interface MaintenanceWindow {
  id: string;
  factoryId: string;
  machineId: string;
  title: string;
  startAt: string; // UTC ISO
  endAt: string; // UTC ISO
  type: 'MAINTENANCE' | 'DOWNTIME';
  notes?: string;
}

export interface Product {
  id: string;
  factoryId: string;
  sku: string;
  name: string;
  description: string;
  unitOfMeasure: string;
  isActive: boolean;
  createdAt: string;
}

export interface ProductionRoute {
  id: string;
  productId: string;
  routeName: string;
  version: number;
  isActive: boolean;
  createdAt: string;
}

export interface RouteOperation {
  id: string;
  routeId: string;
  operationCode: string;
  operationName: string;
  sequenceNumber: number;
  description: string;
  requiredCapability: string;
  setupTimeMinutes: number;
  runTimeMinutesPerUnit: number;
  allowAlternateMachine: boolean;
  isActive: boolean;
}

export interface RouteOperationMachine {
  id: string;
  routeOperationId: string;
  machineId: string;
  preferenceRank: number; // 1 = primary preferred
}

export interface Material {
  id: string;
  factoryId: string;
  materialCode: string;
  materialName: string;
  unitOfMeasure: string;
  currentStock: number;
  minimumStock: number;
  createdAt: string;
}

export interface OrderMaterialRequirement {
  id: string;
  orderId: string;
  materialId: string;
  requiredQuantity: number;
  availableQuantity: number;
  expectedArrivalAt: string | null; // UTC ISO or null if unknown
  createdAt: string;
}

export interface CustomerOrder {
  id: string;
  factoryId: string;
  orderNumber: string;
  customerName: string;
  productId: string;
  quantity: number;
  orderDate: string; // UTC ISO
  requestedDueAt: string; // UTC ISO
  priority: OrderPriority;
  status: OrderStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledOperation {
  id: string;
  orderId: string;
  orderNumber: string;
  productId: string;
  productName: string;
  routeOperationId: string;
  operationCode: string;
  operationName: string;
  sequenceNumber: number;
  machineId: string | null;
  machineCode: string | null;
  startAt: string | null; // UTC ISO
  endAt: string | null; // UTC ISO
  setupDurationMinutes: number;
  runDurationMinutes: number;
  totalDurationMinutes: number;
  overtimeMinutes: number;
  waitingMinutes: number;
  status: OperationStatus;
  isFrozen: boolean;
  scheduleRunId: string;
  blockingReason: string | null;
  usedAlternateMachine: boolean;
}

export interface OrderFeasibility {
  orderId: string;
  orderNumber: string;
  customerName: string;
  productId: string;
  productName: string;
  quantity: number;
  priority: OrderPriority;
  requestedDueAt: string;
  earliestStartAt: string | null;
  plannedCompletionAt: string | null;
  /** Positive means hours early; negative means hours late */
  slackHours: number | null;
  hoursLate: number;
  allocatedOperations: number;
  totalOperations: number;
  unscheduledOperations: number;
  totalProductionMinutes: number;
  totalWaitingMinutes: number;
  materialConstraints: string[];
  machineConstraints: string[];
  bottleneckMachineCode: string | null;
  feasibilityStatus: FeasibilityStatus;
  decision: PromiseDecision;
  explanation: string;
}

export interface MachineUtilizationMetric {
  machineId: string;
  machineCode: string;
  machineName: string;
  status: MachineStatus;
  occupiedMinutes: number; // includes setup + run time
  availableMinutes: number;
  downtimeMinutes: number;
  overtimeMinutes: number;
  utilizationPercent: number;
  scheduledOperationCount: number;
  isBottleneck: boolean;
  estimatedOperatingCost: number | null;
  estimatedOvertimeCost: number | null;
}

export interface ScheduleMetrics {
  windowStartAt: string;
  windowEndAt: string;
  includesSetupTime: true;
  totalOrders: number;
  scheduledOrders: number;
  unscheduledOrders: number;
  onTimeOrders: number;
  atRiskOrders: number;
  lateOrders: number;
  noCapacityOrders: number;
  completedOperations: number;
  plannedOperations: number;
  unscheduledOperations: number;
  totalPlannedProductionHours: number;
  totalAvailableMachineHours: number;
  totalWaitingHours: number;
  totalOvertimeHours: number;
  overallMachineUtilizationPercent: number;
  makespanHours: number;
  totalWeightedTardiness: number;
  estimatedOperatingCost: number | null;
  estimatedOvertimeCost: number | null;
  hasCompleteCostData: boolean;
  bottleneckMachines: MachineUtilizationMetric[];
  machineMetrics: MachineUtilizationMetric[];
}

export interface ActionableInsight {
  id: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  category: 'BOTTLENECK' | 'DELIVERY_RISK' | 'MATERIAL' | 'CAPACITY';
  message: string;
  relatedMachineCode?: string;
  relatedOrderNumber?: string;
}

export interface ScheduleRunResult {
  id: string;
  factoryId: string;
  scenarioId: string | null;
  runType: 'BASELINE' | 'WHAT_IF' | 'DISRUPTION' | 'RECOVERY';
  generatedAt: string;
  anchorTimeAt: string;
  algorithmNote: string;
  operations: ScheduledOperation[];
  orderFeasibilities: OrderFeasibility[];
  metrics: ScheduleMetrics;
  insights: ActionableInsight[];
  validationWarnings: string[];
  invariantsValid: boolean;
  invariantViolations: string[];
}

export interface DisruptionEvent {
  id: string;
  disruptionType: DisruptionType;
  affectedMachineId?: string;
  affectedShiftId?: string;
  affectedMaterialId?: string;
  affectedOrderIds?: string[];
  startAt: string; // UTC ISO
  endAt: string; // UTC ISO
  revisedArrivalAt?: string; // UTC ISO for MATERIAL_DELAY
  urgentOrder?: {
    orderNumber: string;
    customerName: string;
    productId: string;
    quantity: number;
    requestedDueAt: string;
    priority: OrderPriority;
  };
  severity: DisruptionSeverity;
  description: string;
}

export interface OvertimeWindow {
  id: string;
  machineId: string;
  startAt: string;
  endAt: string;
  overtimeCostPerHour: number | null;
}

export interface PriorityOverride {
  orderId: string;
  newPriority: OrderPriority;
}

export interface ObjectiveWeights {
  unscheduledOperationPenalty: number;
  weightedTardinessPenaltyPerHour: number;
  incrementalCostPenaltyPerThousand: number;
  scheduleChangePenaltyPerOp: number;
}

export interface AffectedOrderDelta {
  orderId: string;
  orderNumber: string;
  customerName: string;
  productName: string;
  priority: OrderPriority;
  requestedDueAt: string;
  baselineCompletionAt: string | null;
  revisedCompletionAt: string | null;
  baselineStatus: FeasibilityStatus;
  revisedStatus: FeasibilityStatus;
  delayDeltaHours: number; // positive means later than baseline
}

export interface ScoreBreakdown {
  unscheduledScore: number;
  weightedTardinessScore: number;
  incrementalCostScore: number;
  scheduleChurnScore: number;
  totalScore: number;
}

export interface RecoveryCandidateResult {
  strategy: RecoveryStrategyType;
  label: string;
  description: string;
  schedule: ScheduleRunResult;
  overtimeWindows: OvertimeWindow[];
  priorityOverrides: PriorityOverride[];
  changedOperationCount: number;
  incrementalOperatingCost: number | null;
  overtimeCost: number | null;
  incrementalTotalCost: number | null;
  delayAddedVsBaselineHours: number;
  affectedOrders: AffectedOrderDelta[];
  scoreBreakdown: ScoreBreakdown;
  rank: number;
  isRecommended: boolean;
}

export interface SimulationScenario {
  id: string;
  factoryId: string;
  scenarioName: string;
  description: string;
  primaryDisruptionType: DisruptionType;
  events: DisruptionEvent[];
  overtimeWindows: OvertimeWindow[];
  priorityOverrides: PriorityOverride[];
  objectiveWeights: ObjectiveWeights;
  status: 'DRAFT' | 'ANALYZED' | 'APPROVED' | 'APPLIED';
  baselineScheduleRunId: string;
  recommendedStrategy: RecoveryStrategyType;
  selectedRecoveryStrategy: RecoveryStrategyType | null;
  decisionExplanation: string;
  affectedOperationIds: string[];
  candidates: RecoveryCandidateResult[];
  createdBy: string;
  createdAt: string;
  appliedAt?: string;
}

export interface FactoryWorkspaceState {
  organization: Organization;
  factory: Factory;
  shifts: Shift[];
  machines: Machine[];
  machineShiftAssignments: MachineShiftAssignment[];
  maintenanceWindows: MaintenanceWindow[];
  products: Product[];
  routes: ProductionRoute[];
  routeOperations: RouteOperation[];
  routeOperationMachines: RouteOperationMachine[];
  materials: Material[];
  orders: CustomerOrder[];
  orderMaterialRequirements: OrderMaterialRequirement[];
  /** Fixed or active operational progress persisted from the shop floor */
  fixedOperations: ScheduledOperation[];
  scenarios: SimulationScenario[];
  objectiveWeights: ObjectiveWeights;
  lastScheduleRunId: string | null;
  lastGeneratedAt: string | null;
}

export const DEFAULT_OBJECTIVE_WEIGHTS: ObjectiveWeights = {
  unscheduledOperationPenalty: 10000,
  weightedTardinessPenaltyPerHour: 120,
  incrementalCostPenaltyPerThousand: 25,
  scheduleChangePenaltyPerOp: 15,
};

export const PRIORITY_LABELS: Record<OrderPriority, string> = {
  1: 'Critical',
  2: 'High',
  3: 'Normal',
  4: 'Low',
  5: 'Lowest',
};

export const PRIORITY_WEIGHTS: Record<OrderPriority, number> = {
  1: 5,
  2: 4,
  3: 3,
  4: 2,
  5: 1,
};
