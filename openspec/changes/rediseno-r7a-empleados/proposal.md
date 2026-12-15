# Proposal: Rediseño R7a — Empleados de planilla (lista)

## Intent

Make `/planilla/empleados` match PDF screen 10/10: in-page header, 4 KPIs about the payroll, department chips, active-advance visibility per person, and a per-row "..." menu so incidencias/anticipos/baja start from the person. Today the list has no row actions, hides advances, and the header (with a quincena selector that the PDF omits) lives in the shared `PlanillaLayout`.

## Scope

### In Scope
- `PlanillaLayout`: per-route `ownHeader` flag; on `/planilla/empleados` only, the shared header (title + quincena selector) is not rendered. Other ~17 routes unchanged.
- `PageHeader` (eyebrow PLANILLA, H1 Empleados, description, Importar desde Excel + Nuevo empleado gated by `can_create`).
- KPIs: En planilla, Por departamento, Anticipos activos (pending balance + "N empleados"), Nuevos (current SV calendar month).
- Department `FilterChips` with counts + "Sin departamento"; search by name/code; secondary Estado select (default Activos).
- Row: Avatar + name + cargo, red "Anticipo activo · cuota de $X", department pill, "—" for missing Ingreso/Sueldo, Estado pill; code removed from row (still searchable).
- `RowActionsMenu`: Ver perfil, Registrar incidencia (type chooser → module), Registrar anticipo (`AnticipoModal` + additive `empleadoInicial`), Editar datos, separator, Dar de baja (ConfirmModal Inactivar/Liquidar + active-commitments warning).
- Mobile cards + sheet menu + scrolling chips; real English i18n; rewritten tests; e2e `empleados.spec.ts` update.

### Out of Scope (R7b / later)
- Employee preselection in the other 8 incidencia modules; profile/form restyle.
- Users/roles, `user_profiles`, permission matrix.
- Migrations, RLS, RPCs, catalog color changes.
- "Eliminar" from the list (stays in profile, admin only).

## Capabilities

### New Capabilities
- `planilla-empleados-list`: payroll employee list (header, KPIs, filters, rows, row actions, layout exception).

### Modified Capabilities
- None (no `openspec/specs/` entry covers planilla; `ui-primitives` unchanged).

## Approach

Frontend only. One lightweight summary read of employees (`estado, departamento, fecha_ingreso`, chunked by 1000) feeds KPIs and chip counts via pure functions; one read of active advances (chunked) feeds the KPI and row lines. Server pagination stays; `departamento` joins `EmpleadoFilters`. Menu items come from a pure builder gated by `usePermission('planilla_empleados')` + planilla roles.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src/ui/features/planilla/PlanillaLayout.tsx` | Modified | `ownHeader` flag |
| `src/ui/features/planilla/EmpleadosListView.tsx` (+test) | Modified | Full redesign |
| `src/ui/features/planilla/empleados/*` | New | Pure helpers, row parts, menu builder, chooser, baja modal |
| `src/ui/features/planilla/components/AnticipoModal.tsx` | Modified | Optional `empleadoInicial` |
| `src/ui/features/planilla/EmpleadoDetailView.tsx` | Modified | Uses extracted `useCompromisosActivos` (behavior-preserving) |
| `src/services/planillaEmpleadosService.ts`, `anticiposService.ts` | Modified | Summary/active reads, `departamento` filter |
| `src/store/planillaEmpleadosStore.ts` | Modified | Default filter Activos |
| `public/locales/{es,en}/common.json`, `e2e/empleados.spec.ts` | Modified | Keys, e2e texts |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Layout regression in other planilla views | Low | Flag only on one route; test other routes keep selector |
| "Nuevos" semantics change (quincena → month) | Med | Spec + test; user-approved |
| Accidental baja | Med | ConfirmModal, default Inactivar, commitments warning, `can_edit` gate |
| Multiple PostgREST `or` filters (search + Sin departamento) | Med | Service test of query shape + manual QA |
| e2e breaks on new texts | High | Update spec in same change |

**DB/RLS impact: none.** `planilla_anticipos` SELECT is tenant-wide, so aprobador can read the KPI.

## Rollback Plan

Revert the R7a commit(s). No data/schema changes; `AnticipoModal` prop is optional and `ownHeader` defaults off.

## Dependencies

- R1–R6a primitives on `origin/main` (present at e025eeb).

## Success Criteria

- [ ] Empleados matches PDF 10/10 on desktop; mobile usable with sheet menu.
- [ ] Other planilla routes still show the shared header and quincena selector.
- [ ] All spec scenarios covered by vitest; full suite green except 'Manzana'; tsc clean; no new `[EN]` placeholders.
