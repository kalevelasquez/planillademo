# Planilla Empleados List Specification

## Purpose

Payroll employee list at `/planilla/empleados` (PDF 10/10): header, KPIs, filters, rows and row actions. Users/roles are out of scope.

## Requirements

### Requirement: Route-owned header

`PlanillaLayout` MUST NOT render its shared header (title, description, quincena selector) on `/planilla/empleados`. Every other planilla route MUST keep it unchanged. The view MUST render a page header: eyebrow "PLANILLA", H1 "Empleados", description, "Importar desde Excel" and "Nuevo empleado", both only with `can_create`.

#### Scenario: Empleados owns its header
- GIVEN a user with `can_create` on `/planilla/empleados`
- THEN one H1 "Empleados" and both actions show, and no quincena selector

#### Scenario: Other routes unchanged
- GIVEN `/planilla/anticipos` with quincenas loaded
- THEN the shared header and quincena selector render

#### Scenario: No create permission
- GIVEN `can_create` false
- THEN neither action renders

### Requirement: KPIs

| KPI | Value | Hint |
|---|---|---|
| En planilla | active employees | "Todos activos" if none inactive/liquidated, else "N fuera de planilla" |
| Por departamento | catalog departments with ≥1 active employee | names (max 5, then "y N más") |
| Anticipos activos | Σ(monto_total − monto_pagado) of `activo` advances, USD | "N empleados" (distinct) |
| Nuevos | employees with `fecha_ingreso` in the current El Salvador calendar month | "Ingresaron este mes" |

KPIs MUST NOT depend on the selected quincena or on list filters. Soft-deleted employees MUST be excluded. A failed source MUST show "—" for its KPIs with a retry, never 0.

#### Scenario: Month boundary in SV time
- GIVEN now = 2027-01-01T03:00Z (Dec 31 21:00 SV) and a hire on 2026-12-31
- THEN Nuevos counts it

#### Scenario: Advance balance
- GIVEN active advances 200/50 paid (emp A) and 10/0 (emp B), and one `saldado`
- THEN Anticipos activos = $160.00 with "2 empleados"

#### Scenario: Advances fail
- WHEN the advances read fails
- THEN that KPI shows "—", other KPIs render, and rows show no advance line

### Requirement: Filters

The list MUST offer department chips: "Todos" plus each catalog department with count > 0, and "Sin departamento" (null, empty or not in the catalog) when > 0. Counts MUST reflect the Estado filter, not the search. A secondary Estado select MUST default to Activos (options Activos, Inactivos, Liquidados, Todos). Search MUST match name and employee codes (existing extra fields MAY still match). Filters and search MUST survive navigating to a profile and back. Chips MUST scroll horizontally on mobile.

#### Scenario: Department chip
- WHEN the user picks "Bodega 4"
- THEN only Bodega employees of the current Estado show, paginated

#### Scenario: Unknown department
- GIVEN an employee with departamento "Contabilidad" not in the catalog
- THEN it counts and filters under "Sin departamento"

#### Scenario: Default estado
- GIVEN first visit
- THEN only `activo` employees list and Estado shows Activos

### Requirement: Row content

Each row/card MUST show Avatar, name, cargo (or "—"), department pill colored by catalog `color_key` (neutral if unknown, "—" if empty), Ingreso date or "—", Sueldo or "—", Estado pill. The employee code MUST NOT be shown. With an active advance the row MUST show a red line "Anticipo activo · cuota de $X" (X = sum of current cuotas).

#### Scenario: Advance line
- GIVEN an employee with an active advance cuota 50
- THEN "Anticipo activo · cuota de $50.00" shows

#### Scenario: Missing salary
- GIVEN `sueldo_mensual` null
- THEN Sueldo shows "—"

### Requirement: Row actions

Each row MUST have a "..." menu (sheet on mobile). Clicking the row elsewhere MUST open the profile.

| Item | Behavior | Enabled when |
|---|---|---|
| Ver perfil | `/planilla/empleados/:id` | always |
| Registrar incidencia | type chooser (9 types); Anticipo opens the advance modal, others navigate to their module | role admin/preparador |
| Registrar anticipo | `AnticipoModal` preselected with the employee | role admin/preparador and employee `activo` |
| Editar datos | profile | `can_edit` |
| Dar de baja (destructive, after separator) | confirm modal | `can_edit` and employee `activo` |

Disabled items MUST show a `disabledReason`.

#### Scenario: Aprobador
- GIVEN aprobador_planilla (view only)
- THEN only Ver perfil is enabled; others show a reason

#### Scenario: Registrar anticipo
- WHEN a preparador picks Registrar anticipo
- THEN `AnticipoModal` opens with that employee selected; after save the row and KPI refresh

#### Scenario: Incidencia chooser
- WHEN the user picks "Horas extras"
- THEN the app navigates to `/planilla/horas-extras`

### Requirement: Dar de baja

The confirm modal MUST offer Inactivar (default) and Liquidar, MUST list the employee's active commitments (advances, discounts, overtime in the active quincena) when any, and on confirm MUST set `estado` via the existing update, toast, and refresh list, chips and KPIs. Failure MUST toast the error and keep the modal open. "Eliminar" MUST NOT appear in the list.

#### Scenario: Inactivate with commitments
- GIVEN an active employee with one active advance
- WHEN Dar de baja is confirmed with default choice
- THEN the warning was shown, `estado` becomes `inactivo`, and the employee leaves the Activos list

#### Scenario: Liquidar
- WHEN the user selects Liquidar and confirms
- THEN `estado` becomes `liquidado`

### Requirement: AnticipoModal preselection

`AnticipoModal` MUST accept an optional `empleadoInicial`; when absent, behavior MUST be unchanged.

#### Scenario: Existing usage
- GIVEN AnticiposView opens the modal without `empleadoInicial`
- THEN no employee is preselected

### Requirement: i18n

All new strings MUST exist in es and en with real English (no `[EN]`), plurals for counts.

#### Scenario: English
- GIVEN language en
- THEN the header reads "Employees" and the chip reads "No department"
