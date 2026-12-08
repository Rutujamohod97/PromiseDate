import {
  DEFAULT_OBJECTIVE_WEIGHTS,
  type CustomerOrder,
  type DisruptionEvent,
  type FactoryWorkspaceState,
  type Machine,
  type MachineShiftAssignment,
  type MaintenanceWindow,
  type Material,
  type OrderMaterialRequirement,
  type Product,
  type ProductionRoute,
  type RouteOperation,
  type RouteOperationMachine,
  type ScheduledOperation,
  type Shift,
} from '../../types/domain';
import { getZonedParts, zonedWallTimeToUtcMs } from '../scheduler/calendar';
import { generateProductionSchedule } from '../scheduler/engine';
import { runDisruptionRecoverySimulation } from '../simulator/disruptionEngine';

const TIMEZONE = 'Asia/Kolkata';

/**
 * Returns the UTC ms timestamp of 06:00 AM IST on the anchor date (start of Morning Shift)
 * so all demo schedules and scenarios align cleanly with current calendar dates.
 */
export function getDemoAnchorTimeMs(referenceDate: Date = new Date()): number {
  const parts = getZonedParts(referenceDate.getTime(), TIMEZONE);
  return zonedWallTimeToUtcMs(parts.year, parts.month, parts.day, 6 * 60, TIMEZONE);
}

function addHoursIso(baseMs: number, hours: number): string {
  return new Date(baseMs + Math.round(hours * 3_600_000)).toISOString();
}

/**
 * Builds the reproducible "Apex Precision Manufacturing" demonstration workspace
 * anchored relative to the current day so dates never become stale.
 */
export function createDemoFactoryWorkspace(referenceDate: Date = new Date()): FactoryWorkspaceState {
  const anchorMs = getDemoAnchorTimeMs(referenceDate);
  const createdIso = new Date(anchorMs - 7 * 86_400_000).toISOString();

  const factoryId = 'fac-apex-pune-01';
  const orgId = 'org-apex-precision';

  const shifts: Shift[] = [
    {
      id: 'shift-morning',
      factoryId,
      name: 'Morning Shift (A)',
      weekdays: [1, 2, 3, 4, 5, 6], // Mon-Sat
      startMinute: 6 * 60, // 06:00
      endMinute: 14 * 60, // 14:00
      breaks: [
        {
          id: 'brk-a-1',
          name: 'Mid-Shift Tea & Tooling Check',
          startMinute: 10 * 60,
          endMinute: 10 * 60 + 30,
        },
      ],
      isActive: true,
      createdAt: createdIso,
    },
    {
      id: 'shift-afternoon',
      factoryId,
      name: 'Afternoon Shift (B)',
      weekdays: [1, 2, 3, 4, 5, 6], // Mon-Sat
      startMinute: 14 * 60, // 14:00
      endMinute: 22 * 60, // 22:00
      breaks: [
        {
          id: 'brk-b-1',
          name: 'Shift Meal Break',
          startMinute: 18 * 60,
          endMinute: 18 * 60 + 30,
        },
      ],
      isActive: true,
      createdAt: createdIso,
    },
    {
      id: 'shift-night',
      factoryId,
      name: 'Overnight Shift (C)',
      weekdays: [1, 2, 3, 4, 5], // Mon-Fri overnight crossing midnight
      startMinute: 22 * 60, // 22:00
      endMinute: 6 * 60, // 06:00 next day
      breaks: [
        {
          id: 'brk-c-1',
          name: 'Overnight Break',
          startMinute: 2 * 60,
          endMinute: 2 * 60 + 30,
        },
      ],
      isActive: true,
      createdAt: createdIso,
    },
  ];

  const machines: Machine[] = [
    {
      id: 'mach-laser-01',
      factoryId,
      machineCode: 'LASER-CUT-01',
      machineName: '4kW Fiber Laser Cutter',
      machineType: 'Sheet & Plate Cutting',
      capabilities: ['LASER_CUTTING'],
      hourlyOperatingCost: 1450,
      overtimeCostPerHour: 2100,
      status: 'RUNNING',
      isActive: true,
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'mach-cnc-01',
      factoryId,
      machineCode: 'CNC-01',
      machineName: '5-Axis Vertical Machining Center',
      machineType: 'CNC Machining',
      capabilities: ['CNC_MACHINING', 'CNC_TURNING'],
      hourlyOperatingCost: 2200,
      overtimeCostPerHour: 3100,
      status: 'RUNNING',
      isActive: true,
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'mach-cnc-02',
      factoryId,
      machineCode: 'CNC-02',
      machineName: '3-Axis Production CNC Mill',
      machineType: 'CNC Machining',
      capabilities: ['CNC_MACHINING'],
      hourlyOperatingCost: 1950,
      overtimeCostPerHour: 2750,
      status: 'AVAILABLE',
      isActive: true,
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'mach-drill-01',
      factoryId,
      machineCode: 'DRILL-01',
      machineName: 'Multi-Spindle Drilling & Tapping Unit',
      machineType: 'Drilling & Tapping',
      capabilities: ['DRILLING', 'TAPPING'],
      hourlyOperatingCost: 1100,
      overtimeCostPerHour: 1600,
      status: 'AVAILABLE',
      isActive: true,
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'mach-finish-01',
      factoryId,
      machineCode: 'FINISH-01',
      machineName: 'Automated Shot-Blast & Powder Coat Line',
      machineType: 'Surface Finishing',
      capabilities: ['SURFACE_FINISHING'],
      hourlyOperatingCost: 950,
      overtimeCostPerHour: 1400,
      status: 'AVAILABLE',
      isActive: true,
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'mach-assembly-01',
      factoryId,
      machineCode: 'ASSEMBLY-01',
      machineName: 'Precision Sub-Assembly & CMM QA Cell',
      machineType: 'Assembly & Quality',
      capabilities: ['ASSEMBLY', 'QUALITY_INSPECTION', 'PACKING'],
      hourlyOperatingCost: 850,
      overtimeCostPerHour: 1250,
      status: 'AVAILABLE',
      isActive: true,
      createdAt: createdIso,
      updatedAt: createdIso,
    },
  ];

  // Shift assignments: Morning + Afternoon on all 6 machines; Overnight on LASER-CUT-01 & CNC-01
  const machineShiftAssignments: MachineShiftAssignment[] = [
    ...machines.map((m) => ({
      id: `msa-${m.id}-morning`,
      machineId: m.id,
      shiftId: 'shift-morning',
      createdAt: createdIso,
    })),
    ...machines.map((m) => ({
      id: `msa-${m.id}-afternoon`,
      machineId: m.id,
      shiftId: 'shift-afternoon',
      createdAt: createdIso,
    })),
    {
      id: 'msa-mach-laser-01-night',
      machineId: 'mach-laser-01',
      shiftId: 'shift-night',
      createdAt: createdIso,
    },
    {
      id: 'msa-mach-cnc-01-night',
      machineId: 'mach-cnc-01',
      shiftId: 'shift-night',
      createdAt: createdIso,
    },
  ];

  // Planned preventive maintenance on DRILL-01 tomorrow 11:00–13:30 IST
  const maintenanceWindows: MaintenanceWindow[] = [
    {
      id: 'mw-drill-pm-01',
      factoryId,
      machineId: 'mach-drill-01',
      title: 'Scheduled Spindle Lubrication & Alignment PM',
      startAt: addHoursIso(anchorMs, 29), // +1 day 11:00 IST
      endAt: addHoursIso(anchorMs, 31.5), // +1 day 13:30 IST
      type: 'MAINTENANCE',
      notes: 'Routine 250-hour preventive maintenance window.',
    },
  ];

  const products: Product[] = [
    {
      id: 'prod-amb-001',
      factoryId,
      sku: 'AMB-001',
      name: 'Automotive Mounting Bracket',
      description: 'Stamped and CNC-finished structural chassis mounting bracket.',
      unitOfMeasure: 'Pieces',
      isActive: true,
      createdAt: createdIso,
    },
    {
      id: 'prod-psh-002',
      factoryId,
      sku: 'PSH-002',
      name: 'Precision Drive Shaft',
      description: 'EN24 alloy steel machined drive shaft with precision bore drilling.',
      unitOfMeasure: 'Pieces',
      isActive: true,
      createdAt: createdIso,
    },
    {
      id: 'prod-ich-003',
      factoryId,
      sku: 'ICH-003',
      name: 'Industrial Connector Housing',
      description: 'Aluminum 6061 milled waterproof enclosure with assembled seal.',
      unitOfMeasure: 'Pieces',
      isActive: true,
      createdAt: createdIso,
    },
    {
      id: 'prod-ssp-004',
      factoryId,
      sku: 'SSP-004',
      name: 'Steel Support Plate',
      description: 'Laser-profiled SS304 structural load plate with powder coating.',
      unitOfMeasure: 'Pieces',
      isActive: true,
      createdAt: createdIso,
    },
  ];

  const routes: ProductionRoute[] = [
    {
      id: 'route-amb-v1',
      productId: 'prod-amb-001',
      routeName: 'AMB-001 Standard Fabrication Route',
      version: 1,
      isActive: true,
      createdAt: createdIso,
    },
    {
      id: 'route-psh-v1',
      productId: 'prod-psh-002',
      routeName: 'PSH-002 Precision Shaft Route',
      version: 1,
      isActive: true,
      createdAt: createdIso,
    },
    {
      id: 'route-ich-v1',
      productId: 'prod-ich-003',
      routeName: 'ICH-003 Housing Mill & Assembly Route',
      version: 1,
      isActive: true,
      createdAt: createdIso,
    },
    {
      id: 'route-ssp-v1',
      productId: 'prod-ssp-004',
      routeName: 'SSP-004 Plate Cutting & Finishing Route',
      version: 1,
      isActive: true,
      createdAt: createdIso,
    },
  ];

  const routeOperations: RouteOperation[] = [
    // AMB-001 (6 operations matching specification)
    {
      id: 'rop-amb-1',
      routeId: 'route-amb-v1',
      operationCode: 'AMB-OP10',
      operationName: 'Laser Blank Cutting',
      sequenceNumber: 1,
      description: 'Profile blank plates from 6mm steel sheet.',
      requiredCapability: 'LASER_CUTTING',
      setupTimeMinutes: 20,
      runTimeMinutesPerUnit: 0.25,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-amb-2',
      routeId: 'route-amb-v1',
      operationCode: 'AMB-OP20',
      operationName: 'CNC Contour Machining',
      sequenceNumber: 2,
      description: 'Mill mounting datum faces and precision slots.',
      requiredCapability: 'CNC_MACHINING',
      setupTimeMinutes: 30,
      runTimeMinutesPerUnit: 0.55,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-amb-3',
      routeId: 'route-amb-v1',
      operationCode: 'AMB-OP30',
      operationName: 'Multi-Hole Drilling & Tapping',
      sequenceNumber: 3,
      description: 'Drill M10 bolt pattern and tap mounting threads.',
      requiredCapability: 'DRILLING',
      setupTimeMinutes: 15,
      runTimeMinutesPerUnit: 0.25,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-amb-4',
      routeId: 'route-amb-v1',
      operationCode: 'AMB-OP40',
      operationName: 'Surface Finishing',
      sequenceNumber: 4,
      description: 'Deburr, phosphate wash, and protective black coat.',
      requiredCapability: 'SURFACE_FINISHING',
      setupTimeMinutes: 15,
      runTimeMinutesPerUnit: 0.2,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-amb-5',
      routeId: 'route-amb-v1',
      operationCode: 'AMB-OP50',
      operationName: 'Quality Inspection',
      sequenceNumber: 5,
      description: 'Dimensional CMM sampling and thread gauge verification.',
      requiredCapability: 'QUALITY_INSPECTION',
      setupTimeMinutes: 10,
      runTimeMinutesPerUnit: 0.12,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-amb-6',
      routeId: 'route-amb-v1',
      operationCode: 'AMB-OP60',
      operationName: 'Export Packing',
      sequenceNumber: 6,
      description: 'Rust-inhibitor wrap, barcode labeling, and palletizing.',
      requiredCapability: 'PACKING',
      setupTimeMinutes: 10,
      runTimeMinutesPerUnit: 0.08,
      allowAlternateMachine: true,
      isActive: true,
    },

    // PSH-002 (4 operations)
    {
      id: 'rop-psh-1',
      routeId: 'route-psh-v1',
      operationCode: 'PSH-OP10',
      operationName: 'CNC Rough & Finish Machining',
      sequenceNumber: 1,
      description: 'Precision concentric machining of EN24 shaft profile.',
      requiredCapability: 'CNC_MACHINING',
      setupTimeMinutes: 35,
      runTimeMinutesPerUnit: 0.85,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-psh-2',
      routeId: 'route-psh-v1',
      operationCode: 'PSH-OP20',
      operationName: 'Cross-Bore Drilling',
      sequenceNumber: 2,
      description: 'Drill keyway lubrication ports and pin bores.',
      requiredCapability: 'DRILLING',
      setupTimeMinutes: 20,
      runTimeMinutesPerUnit: 0.3,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-psh-3',
      routeId: 'route-psh-v1',
      operationCode: 'PSH-OP30',
      operationName: 'Surface Polishing & Coating',
      sequenceNumber: 3,
      description: 'Fine surface polish and anti-corrosion oil coat.',
      requiredCapability: 'SURFACE_FINISHING',
      setupTimeMinutes: 15,
      runTimeMinutesPerUnit: 0.25,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-psh-4',
      routeId: 'route-psh-v1',
      operationCode: 'PSH-OP40',
      operationName: 'Runout QA & Dispatch Pack',
      sequenceNumber: 4,
      description: 'Concentricity inspection and tube packaging.',
      requiredCapability: 'QUALITY_INSPECTION',
      setupTimeMinutes: 10,
      runTimeMinutesPerUnit: 0.15,
      allowAlternateMachine: true,
      isActive: true,
    },

    // ICH-003 (5 operations)
    {
      id: 'rop-ich-1',
      routeId: 'route-ich-v1',
      operationCode: 'ICH-OP10',
      operationName: 'Aluminum Plate Cutting',
      sequenceNumber: 1,
      description: 'Cut housing base plates from AL6061 stock.',
      requiredCapability: 'LASER_CUTTING',
      setupTimeMinutes: 15,
      runTimeMinutesPerUnit: 0.2,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-ich-2',
      routeId: 'route-ich-v1',
      operationCode: 'ICH-OP20',
      operationName: 'CNC Cavity Milling',
      sequenceNumber: 2,
      description: 'Pocket mill internal connector cavity and O-ring groove.',
      requiredCapability: 'CNC_MACHINING',
      setupTimeMinutes: 30,
      runTimeMinutesPerUnit: 0.7,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-ich-3',
      routeId: 'route-ich-v1',
      operationCode: 'ICH-OP30',
      operationName: 'Flange Drilling',
      sequenceNumber: 3,
      description: 'Drill 4-corner flange mounting holes.',
      requiredCapability: 'DRILLING',
      setupTimeMinutes: 15,
      runTimeMinutesPerUnit: 0.2,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-ich-4',
      routeId: 'route-ich-v1',
      operationCode: 'ICH-OP40',
      operationName: 'Gasket & Insert Sub-Assembly',
      sequenceNumber: 4,
      description: 'Press-fit brass inserts and seat IP67 silicone seal.',
      requiredCapability: 'ASSEMBLY',
      setupTimeMinutes: 20,
      runTimeMinutesPerUnit: 0.3,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-ich-5',
      routeId: 'route-ich-v1',
      operationCode: 'ICH-OP50',
      operationName: 'Leak Test & Packing',
      sequenceNumber: 5,
      description: 'Pneumatic seal check and foam tray packing.',
      requiredCapability: 'PACKING',
      setupTimeMinutes: 10,
      runTimeMinutesPerUnit: 0.15,
      allowAlternateMachine: true,
      isActive: true,
    },

    // SSP-004 (4 operations)
    {
      id: 'rop-ssp-1',
      routeId: 'route-ssp-v1',
      operationCode: 'SSP-OP10',
      operationName: 'SS304 Laser Profiling',
      sequenceNumber: 1,
      description: 'High-precision contour cutting of 8mm stainless plate.',
      requiredCapability: 'LASER_CUTTING',
      setupTimeMinutes: 20,
      runTimeMinutesPerUnit: 0.35,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-ssp-2',
      routeId: 'route-ssp-v1',
      operationCode: 'SSP-OP20',
      operationName: 'Countersink Drilling',
      sequenceNumber: 2,
      description: 'Drill and countersink load-bearing fastener pattern.',
      requiredCapability: 'DRILLING',
      setupTimeMinutes: 15,
      runTimeMinutesPerUnit: 0.25,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-ssp-3',
      routeId: 'route-ssp-v1',
      operationCode: 'SSP-OP30',
      operationName: 'Passivation & Surface Finish',
      sequenceNumber: 3,
      description: 'Shot-blast edge smoothing and industrial coating.',
      requiredCapability: 'SURFACE_FINISHING',
      setupTimeMinutes: 15,
      runTimeMinutesPerUnit: 0.25,
      allowAlternateMachine: true,
      isActive: true,
    },
    {
      id: 'rop-ssp-4',
      routeId: 'route-ssp-v1',
      operationCode: 'SSP-OP40',
      operationName: 'Flatness QA & Pallet Pack',
      sequenceNumber: 4,
      description: 'Surface plate flatness check and crate strapping.',
      requiredCapability: 'PACKING',
      setupTimeMinutes: 10,
      runTimeMinutesPerUnit: 0.1,
      allowAlternateMachine: true,
      isActive: true,
    },
  ];

  // Compatible machines mapping with explicit alternate machine assignments for CNC operations
  const routeOperationMachines: RouteOperationMachine[] = [
    // AMB-001
    { id: 'rom-1', routeOperationId: 'rop-amb-1', machineId: 'mach-laser-01', preferenceRank: 1 },
    { id: 'rom-2', routeOperationId: 'rop-amb-2', machineId: 'mach-cnc-02', preferenceRank: 1 },
    { id: 'rom-3', routeOperationId: 'rop-amb-2', machineId: 'mach-cnc-01', preferenceRank: 2 }, // Alternate!
    { id: 'rom-4', routeOperationId: 'rop-amb-3', machineId: 'mach-drill-01', preferenceRank: 1 },
    { id: 'rom-5', routeOperationId: 'rop-amb-4', machineId: 'mach-finish-01', preferenceRank: 1 },
    { id: 'rom-6', routeOperationId: 'rop-amb-5', machineId: 'mach-assembly-01', preferenceRank: 1 },
    { id: 'rom-7', routeOperationId: 'rop-amb-6', machineId: 'mach-assembly-01', preferenceRank: 1 },

    // PSH-002
    { id: 'rom-8', routeOperationId: 'rop-psh-1', machineId: 'mach-cnc-01', preferenceRank: 1 },
    { id: 'rom-9', routeOperationId: 'rop-psh-1', machineId: 'mach-cnc-02', preferenceRank: 2 }, // Alternate!
    { id: 'rom-10', routeOperationId: 'rop-psh-2', machineId: 'mach-drill-01', preferenceRank: 1 },
    { id: 'rom-11', routeOperationId: 'rop-psh-3', machineId: 'mach-finish-01', preferenceRank: 1 },
    { id: 'rom-12', routeOperationId: 'rop-psh-4', machineId: 'mach-assembly-01', preferenceRank: 1 },

    // ICH-003
    { id: 'rom-13', routeOperationId: 'rop-ich-1', machineId: 'mach-laser-01', preferenceRank: 1 },
    { id: 'rom-14', routeOperationId: 'rop-ich-2', machineId: 'mach-cnc-02', preferenceRank: 1 },
    { id: 'rom-15', routeOperationId: 'rop-ich-2', machineId: 'mach-cnc-01', preferenceRank: 2 }, // Alternate!
    { id: 'rom-16', routeOperationId: 'rop-ich-3', machineId: 'mach-drill-01', preferenceRank: 1 },
    { id: 'rom-17', routeOperationId: 'rop-ich-4', machineId: 'mach-assembly-01', preferenceRank: 1 },
    { id: 'rom-18', routeOperationId: 'rop-ich-5', machineId: 'mach-assembly-01', preferenceRank: 1 },

    // SSP-004
    { id: 'rom-19', routeOperationId: 'rop-ssp-1', machineId: 'mach-laser-01', preferenceRank: 1 },
    { id: 'rom-20', routeOperationId: 'rop-ssp-2', machineId: 'mach-drill-01', preferenceRank: 1 },
    { id: 'rom-21', routeOperationId: 'rop-ssp-3', machineId: 'mach-finish-01', preferenceRank: 1 },
    { id: 'rom-22', routeOperationId: 'rop-ssp-4', machineId: 'mach-assembly-01', preferenceRank: 1 },
  ];

  const materials: Material[] = [
    {
      id: 'mat-ss304',
      factoryId,
      materialCode: 'MAT-SS304-6MM',
      materialName: 'Stainless Steel 304 Sheet (6mm)',
      unitOfMeasure: 'kg',
      currentStock: 2400,
      minimumStock: 800,
      createdAt: createdIso,
    },
    {
      id: 'mat-al6061',
      factoryId,
      materialCode: 'MAT-AL6061-BIL',
      materialName: 'Aluminum 6061-T6 Extruded Billet',
      unitOfMeasure: 'kg',
      currentStock: 420,
      minimumStock: 500,
      createdAt: createdIso,
    },
    {
      id: 'mat-en24',
      factoryId,
      materialCode: 'MAT-EN24-BAR',
      materialName: 'EN24 Alloy Steel Round Bar (45mm)',
      unitOfMeasure: 'kg',
      currentStock: 1650,
      minimumStock: 600,
      createdAt: createdIso,
    },
    {
      id: 'mat-gasket',
      factoryId,
      materialCode: 'MAT-IP67-KIT',
      materialName: 'IP67 Silicone Seal & Brass Insert Kit',
      unitOfMeasure: 'kits',
      currentStock: 350,
      minimumStock: 250,
      createdAt: createdIso,
    },
  ];

  // 10 realistic customer orders relative to anchorMs
  const orders: CustomerOrder[] = [
    {
      id: 'ord-1001',
      factoryId,
      orderNumber: 'ORD-26-1001',
      customerName: 'Bharat Forge Auto Components',
      productId: 'prod-amb-001',
      quantity: 280,
      orderDate: addHoursIso(anchorMs, -48),
      requestedDueAt: addHoursIso(anchorMs, 20), // Tight Priority 1 deadline — at risk / late if CNC-02 fails
      priority: 1,
      status: 'IN_PROGRESS',
      notes: 'Tier-1 OEM chassis line replenishment. Zero tolerance on late dispatch.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1002',
      factoryId,
      orderNumber: 'ORD-26-1002',
      customerName: 'Tata Mobility Systems',
      productId: 'prod-ich-003',
      quantity: 260,
      orderDate: addHoursIso(anchorMs, -36),
      requestedDueAt: addHoursIso(anchorMs, 26), // Tight Priority 1 deadline heavily impacted by CNC-02 outage
      priority: 1,
      status: 'CONFIRMED',
      notes: 'EV battery harness connector batch.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1003',
      factoryId,
      orderNumber: 'ORD-26-1003',
      customerName: 'Mahindra Powertrain Division',
      productId: 'prod-psh-002',
      quantity: 220,
      orderDate: addHoursIso(anchorMs, -30),
      requestedDueAt: addHoursIso(anchorMs, 38),
      priority: 2,
      status: 'PLANNED',
      notes: 'Requires 100% runout QA report attached to pallet.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1004',
      factoryId,
      orderNumber: 'ORD-26-1004',
      customerName: 'Bosch Chassis India',
      productId: 'prod-amb-001',
      quantity: 340,
      orderDate: addHoursIso(anchorMs, -24),
      requestedDueAt: addHoursIso(anchorMs, 34), // Tight Priority 2 bracket order — slips if CNC-02 goes offline
      priority: 2,
      status: 'CONFIRMED',
      notes: 'Scheduled for Chakan plant delivery gate 3.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1005',
      factoryId,
      orderNumber: 'ORD-26-1005',
      customerName: 'Sundram Precision Engineering',
      productId: 'prod-ssp-004',
      quantity: 420,
      orderDate: addHoursIso(anchorMs, -20),
      requestedDueAt: addHoursIso(anchorMs, 52),
      priority: 3,
      status: 'PLANNED',
      notes: 'Standard SS304 plate lot.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1006',
      factoryId,
      orderNumber: 'ORD-26-1006',
      customerName: 'TVS Drivetrain Technologies',
      productId: 'prod-ich-003',
      quantity: 260,
      orderDate: addHoursIso(anchorMs, -16),
      requestedDueAt: addHoursIso(anchorMs, 48), // Tight after +18h material arrival
      priority: 2,
      status: 'CONFIRMED',
      notes: 'Awaiting incoming AL6061 billet shipment scheduled tomorrow morning.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1007',
      factoryId,
      orderNumber: 'ORD-26-1007',
      customerName: 'Bajaj Industrial Automation',
      productId: 'prod-psh-002',
      quantity: 260,
      orderDate: addHoursIso(anchorMs, -12),
      requestedDueAt: addHoursIso(anchorMs, 76),
      priority: 3,
      status: 'CONFIRMED',
      notes: 'Quarterly scheduled stock replenishment.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1008',
      factoryId,
      orderNumber: 'ORD-26-1008',
      customerName: 'Varroc Engineering Pune',
      productId: 'prod-amb-001',
      quantity: 340,
      orderDate: addHoursIso(anchorMs, -8),
      requestedDueAt: addHoursIso(anchorMs, 86),
      priority: 3,
      status: 'CONFIRMED',
      notes: 'Export-grade anti-rust packaging required.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1009',
      factoryId,
      orderNumber: 'ORD-26-1009',
      customerName: 'Ashok Leyland Commercial Parts',
      productId: 'prod-ssp-004',
      quantity: 480,
      orderDate: addHoursIso(anchorMs, -4),
      requestedDueAt: addHoursIso(anchorMs, 108),
      priority: 4,
      status: 'CONFIRMED',
      notes: 'Flexible dispatch window within the week.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    {
      id: 'ord-1010',
      factoryId,
      orderNumber: 'ORD-26-1010',
      customerName: 'Escorts Hydraulics Ltd',
      productId: 'prod-ich-003',
      quantity: 220,
      orderDate: addHoursIso(anchorMs, -2),
      requestedDueAt: addHoursIso(anchorMs, 120),
      priority: 4,
      status: 'DRAFT',
      notes: 'Pending final commercial PO confirmation from customer.',
      createdAt: createdIso,
      updatedAt: createdIso,
    },
  ];

  // Material requirements (ORD-26-1006 has an incoming AL6061 billet delivery in +18h)
  const orderMaterialRequirements: OrderMaterialRequirement[] = [
    {
      id: 'omr-1001',
      orderId: 'ord-1001',
      materialId: 'mat-ss304',
      requiredQuantity: 420,
      availableQuantity: 420,
      expectedArrivalAt: null,
      createdAt: createdIso,
    },
    {
      id: 'omr-1002',
      orderId: 'ord-1002',
      materialId: 'mat-al6061',
      requiredQuantity: 280,
      availableQuantity: 280,
      expectedArrivalAt: null,
      createdAt: createdIso,
    },
    {
      id: 'omr-1003',
      orderId: 'ord-1003',
      materialId: 'mat-en24',
      requiredQuantity: 360,
      availableQuantity: 360,
      expectedArrivalAt: null,
      createdAt: createdIso,
    },
    {
      id: 'omr-1006',
      orderId: 'ord-1006',
      materialId: 'mat-al6061',
      requiredQuantity: 310,
      availableQuantity: 140,
      expectedArrivalAt: addHoursIso(anchorMs, 18), // Material arrives tomorrow 00:00 IST
      createdAt: createdIso,
    },
  ];

  // One completed operation on ORD-26-1001 (Laser Blank Cutting completed earlier this morning)
  // so we verify completed work is preserved across replanning & disruption recovery!
  const fixedOperations: ScheduledOperation[] = [
    {
      id: 'fixed-ord-1001-op1',
      orderId: 'ord-1001',
      orderNumber: 'ORD-26-1001',
      productId: 'prod-amb-001',
      productName: 'Automotive Mounting Bracket',
      routeOperationId: 'rop-amb-1',
      operationCode: 'AMB-OP10',
      operationName: 'Laser Blank Cutting',
      sequenceNumber: 1,
      machineId: 'mach-laser-01',
      machineCode: 'LASER-CUT-01',
      startAt: addHoursIso(anchorMs, 0), // 06:00 IST
      endAt: addHoursIso(anchorMs, 1.5), // 07:30 IST (90m)
      setupDurationMinutes: 20,
      runDurationMinutes: 70,
      totalDurationMinutes: 90,
      overtimeMinutes: 0,
      waitingMinutes: 0,
      status: 'COMPLETED',
      isFrozen: true,
      scheduleRunId: 'seed-baseline',
      blockingReason: null,
      usedAlternateMachine: false,
    },
  ];

  const workspace: FactoryWorkspaceState = {
    organization: {
      id: orgId,
      name: 'Apex Precision Industrial Group',
      slug: 'apex-precision',
      createdAt: createdIso,
    },
    factory: {
      id: factoryId,
      organizationId: orgId,
      name: 'Apex Precision Manufacturing',
      factoryCode: 'APM-PUN-01',
      address: 'Plot C-42, Chakan MIDC Phase II, Pune, Maharashtra 410501',
      timezone: TIMEZONE,
      currency: 'INR',
      planningHorizonDays: 60,
      riskBufferHours: 8,
      isSampleData: true,
      createdAt: createdIso,
      updatedAt: createdIso,
    },
    shifts,
    machines,
    machineShiftAssignments,
    maintenanceWindows,
    products,
    routes,
    routeOperations,
    routeOperationMachines,
    materials,
    orders,
    orderMaterialRequirements,
    fixedOperations,
    scenarios: [],
    objectiveWeights: { ...DEFAULT_OBJECTIVE_WEIGHTS },
    lastScheduleRunId: null,
    lastGeneratedAt: null,
  };

  // Compute initial baseline schedule and one pre-configured CNC-02 breakdown scenario
  const baseline = generateProductionSchedule({
    runId: 'run-baseline-initial',
    runType: 'BASELINE',
    anchorTimeMs: anchorMs,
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

  // Pre-seeded demonstration disruption: CNC-02 Spindle Bearing Failure (20-hour outage starting +2h)
  const demoEvent: DisruptionEvent = {
    id: 'evt-cnc02-spindle',
    disruptionType: 'MACHINE_BREAKDOWN',
    affectedMachineId: 'mach-cnc-02',
    startAt: addHoursIso(anchorMs, 2), // Today 08:00 IST
    endAt: addHoursIso(anchorMs, 26), // Tomorrow 08:00 IST (24h repair window)
    severity: 'CRITICAL',
    description: 'CNC-02 main spindle bearing overheating and emergency replacement (24h outage).',
  };

  const demoScenario = runDisruptionRecoverySimulation({
    scenarioId: 'scen-cnc02-spindle-demo',
    scenarioName: 'CNC-02 Spindle Bearing Failure (24h Outage)',
    description:
      'Sample disruption scenario: CNC-02 goes offline for 24 hours during peak bracket and connector housing production. Evaluates alternate rerouting to CNC-01, night overtime, and priority adjustments.',
    workspace,
    baselineSchedule: baseline,
    events: [demoEvent],
    anchorTimeMs: anchorMs,
    createdBy: 'Demo Operations Planner',
  });

  workspace.scenarios = [demoScenario];
  workspace.lastScheduleRunId = baseline.id;
  workspace.lastGeneratedAt = baseline.generatedAt;

  return workspace;
}
