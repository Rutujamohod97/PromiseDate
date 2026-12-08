# PromiseDate — Production Intelligence & Disruption Recovery Platform

> **Know what you can deliver. Predict what can go wrong. Decide how to recover.**

PromiseDate is an industrial decision-intelligence platform built for discrete manufacturing units (automotive components, CNC machining, metal fabrication, and assembly facilities). It unifies **PromiseDate** (finite-capacity production scheduling and customer delivery-date feasibility) with **DisruptionOS** (factory disruption simulation, impact calculation, and multi-strategy recovery comparison).

---

## Architecture Overview

```mermaid
flowchart LR
  UI[React + TypeScript Industrial UI] --> State[Workspace & Role Access Layer]
  State --> Engine[Deterministic Finite-Capacity Scheduler\nsrc/lib/scheduler/]
  State --> Sim[DisruptionOS & Recovery Optimizer\nsrc/lib/simulator/]
  State --> Store[Firebase Auth & Firestore Persistence\n+ Isolated Demo Workspace]
  UI --> API[Express Backend /api/*]
  API --> AI[Optional Grounded Gemini Explainer\nNever alters schedules]
```

## Core Modules

### 1. PromiseDate (Finite-Capacity Feasibility & Scheduling)
- **Exact Processing Math**: `SETUP TIME + (ORDER QUANTITY × RUN TIME PER UNIT)` in integer minutes.
- **Timezone-Aware Shift Calendars**: Expands recurring weekly shifts, shift breaks, and overnight shifts crossing midnight in the factory timezone (`Asia/Kolkata`), storing UTC timestamps internally.
- **Strict Constraints**: Enforces machine capability matching, route operation precedence, material arrival constraints, planned maintenance windows, and frozen/completed operation preservation.
- **Feasibility Classification**: Classifies every order as `ON_TIME`, `AT_RISK` (within configurable safety buffer), `LATE`, or `NO_CAPACITY`, with clear commercial decisions (`CAN_ACCEPT`, `CAN_ACCEPT_WITH_RISK`, `DEADLINE_CANNOT_BE_MET`, `INSUFFICIENT_CAPACITY_DATA`).

### 2. DisruptionOS (Simulation & Recovery Optimization)
- Simulates **Machine Breakdowns**, **Planned Maintenance**, **Raw Material Delays**, **Shift Capacity Shortages**, **Urgent Customer Orders**, and multi-event disruptions without mutating the baseline production plan.
- Evaluates 6 plans side-by-side: **Baseline**, **Disrupted (No Recovery)**, **Strategy A (Alternative Machine)**, **Strategy B (Overtime)**, **Strategy C (Reprioritization)**, and **Strategy D (Combined Recovery)**.
- Ranks recovery options via a transparent deterministic objective (unscheduled operations → weighted tardiness → incremental operating/overtime cost → schedule churn).

### 3. Production Planning & Analytics
- Interactive machine-row **Production Gantt Chart** driven directly by scheduler output, highlighting scheduled operations, maintenance/downtime blocks, and overtime windows.
- Real-time **Analytics** computed directly from engine outputs and stored disruption scenarios (never hardcoded).

---

## Assumptions & Limitations
- The scheduling engine uses a **deterministic priority-based list scheduling heuristic** (Priority 1–5 → Requested Due Date → Order Date → ID). It does not claim mathematical global optimality and is architected to plug into an external exact solver (e.g., Google OR-Tools) in a future release.
- Operations are currently **non-preemptive** (each operation must fit within one continuous machine working interval). Operations longer than any continuous shift window are explicitly marked `UNSCHEDULED` with a clear explanation.
- Shift shortage simulations model unavailable machine shift windows (shift-capacity simulation), not individual operator skill rostering.

---

## Local Development & Testing

```bash
npm install
npm test        # Runs all 20 scheduling, calendar, and disruption recovery unit tests
npm run lint    # TypeScript type-checking
npm run build   # Production Vite build
npm run dev     # Starts full-stack Express + Vite server on port 3000
```
