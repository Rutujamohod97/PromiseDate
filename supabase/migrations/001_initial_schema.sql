-- PromiseDate — Production Intelligence & Disruption Recovery Platform
-- Reference PostgreSQL / Supabase relational schema (17 core tables + indexes + RLS)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE profiles (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('OWNER_ADMIN', 'PRODUCTION_PLANNER', 'OPERATOR', 'VIEWER')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE factories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  factory_code TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  currency TEXT NOT NULL DEFAULT 'INR',
  planning_horizon_days INTEGER NOT NULL DEFAULT 60 CHECK (planning_horizon_days BETWEEN 1 AND 365),
  risk_buffer_hours NUMERIC(6,2) NOT NULL DEFAULT 8 CHECK (risk_buffer_hours >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, factory_code)
);

CREATE TABLE shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  weekdays INTEGER[] NOT NULL,
  start_minute INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute INTEGER NOT NULL CHECK (end_minute BETWEEN 0 AND 1439),
  breaks JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE machines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  machine_code TEXT NOT NULL,
  machine_name TEXT NOT NULL,
  machine_type TEXT NOT NULL,
  capabilities TEXT[] NOT NULL DEFAULT '{}',
  hourly_operating_cost NUMERIC(12,2),
  overtime_cost_per_hour NUMERIC(12,2),
  status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'RUNNING', 'MAINTENANCE', 'DOWN', 'INACTIVE')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, machine_code)
);

CREATE TABLE machine_shift_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  machine_id UUID NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  shift_id UUID NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (machine_id, shift_id)
);

CREATE TABLE products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  unit_of_measure TEXT NOT NULL DEFAULT 'Pieces',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, sku)
);

CREATE TABLE production_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  route_name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (product_id, version)
);

CREATE TABLE route_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id UUID NOT NULL REFERENCES production_routes(id) ON DELETE CASCADE,
  operation_code TEXT NOT NULL,
  operation_name TEXT NOT NULL,
  sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
  description TEXT NOT NULL DEFAULT '',
  required_capability TEXT NOT NULL,
  setup_time_minutes INTEGER NOT NULL DEFAULT 0 CHECK (setup_time_minutes >= 0),
  run_time_minutes_per_unit NUMERIC(10,4) NOT NULL CHECK (run_time_minutes_per_unit >= 0),
  allow_alternate_machine BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (route_id, sequence_number)
);

CREATE TABLE route_operation_machines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  route_operation_id UUID NOT NULL REFERENCES route_operations(id) ON DELETE CASCADE,
  machine_id UUID NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  preference_rank INTEGER NOT NULL DEFAULT 1 CHECK (preference_rank > 0),
  UNIQUE (route_operation_id, machine_id)
);

CREATE TABLE materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  material_code TEXT NOT NULL,
  material_name TEXT NOT NULL,
  unit_of_measure TEXT NOT NULL DEFAULT 'kg',
  current_stock NUMERIC(14,2) NOT NULL DEFAULT 0,
  minimum_stock NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, material_code)
);

CREATE TABLE customer_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  order_number TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  product_id UUID NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  order_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  requested_due_at TIMESTAMPTZ NOT NULL,
  priority SMALLINT NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'CONFIRMED', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'DELAYED', 'CANCELLED')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, order_number)
);

CREATE TABLE order_material_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  material_id UUID NOT NULL REFERENCES materials(id),
  required_quantity NUMERIC(14,2) NOT NULL CHECK (required_quantity > 0),
  available_quantity NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
  expected_arrival_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE simulation_scenarios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  scenario_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  disruption_type TEXT NOT NULL CHECK (disruption_type IN ('MACHINE_BREAKDOWN', 'MACHINE_MAINTENANCE', 'MATERIAL_DELAY', 'SHIFT_SHORTAGE', 'URGENT_ORDER')),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ANALYZED', 'APPROVED', 'APPLIED')),
  baseline_schedule_run_id UUID,
  selected_recovery_strategy TEXT,
  created_by UUID REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE schedule_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  scenario_id UUID REFERENCES simulation_scenarios(id) ON DELETE SET NULL,
  run_type TEXT NOT NULL CHECK (run_type IN ('BASELINE', 'WHAT_IF', 'DISRUPTION', 'RECOVERY')),
  input_snapshot JSONB NOT NULL,
  generated_schedule JSONB NOT NULL,
  metrics JSONB NOT NULL,
  objective_score NUMERIC(14,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES profiles(id)
);

CREATE TABLE scheduled_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  route_operation_id UUID NOT NULL REFERENCES route_operations(id),
  machine_id UUID REFERENCES machines(id),
  start_at TIMESTAMPTZ,
  end_at TIMESTAMPTZ,
  setup_duration_minutes INTEGER NOT NULL DEFAULT 0,
  run_duration_minutes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('UNSCHEDULED', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED')),
  is_frozen BOOLEAN NOT NULL DEFAULT false,
  schedule_run_id UUID NOT NULL REFERENCES schedule_runs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE disruptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  scenario_id UUID REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  disruption_type TEXT NOT NULL CHECK (disruption_type IN ('MACHINE_BREAKDOWN', 'MACHINE_MAINTENANCE', 'MATERIAL_DELAY', 'SHIFT_SHORTAGE', 'URGENT_ORDER')),
  affected_machine_id UUID REFERENCES machines(id),
  affected_shift_id UUID REFERENCES shifts(id),
  affected_order_id UUID REFERENCES customer_orders(id),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_at > start_at)
);

CREATE INDEX idx_machines_factory ON machines(factory_id);
CREATE INDEX idx_orders_factory_status ON customer_orders(factory_id, status, priority);
CREATE INDEX idx_scheduled_ops_run_machine ON scheduled_operations(schedule_run_id, machine_id, start_at);
CREATE INDEX idx_scenarios_factory ON simulation_scenarios(factory_id, created_at DESC);
