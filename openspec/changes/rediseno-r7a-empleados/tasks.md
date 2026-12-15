# Tasks: Rediseño R7a — Empleados de planilla (lista)

Strict TDD: RED → GREEN → refactor. Test: `npx vitest run <path>`. Typecheck: `npx tsc --noEmit -p tsconfig.app.json`. Accepted failure: `src/utils/excelUtils.test.ts` 'Manzana'. No build, commit, migrations. `emp/` = `src/ui/features/planilla/empleados/`. Spec PEL = planilla-empleados-list. Decisions D1–D12 in design.md.

## Batch 0: Setup

- [x] 0.1 Worktree `../planilla-r7`, branch `feat/rediseno-r7a-empleados` from `origin/main` (e025eeb), no upstream, `npm ci`. (Done in planning.)

## Batch 1: Characterization (green on current code)

- [x] 1.1 Run `EmpleadoDetailView.test.tsx` (compromisos tests 243-274) and `AnticiposView`-related tests; record baseline. (Baseline: Detail 12/12 + EmpleadosListView 5/5 = 17 passing. No AnticiposView test file exists.)
- [x] 1.2 Create `PlanillaLayout.test.tsx`: `/planilla/anticipos` and `/planilla/empleados` render title + quincena selector (empleados assertion flips in 3.1).
- [x] 1.3 Add `AnticipoModal.test.tsx` case: no `empleadoInicial` → nothing preselected. (Form is hidden behind "Ingresar manualmente" (`estadoIA==='idle'`): with `empleadoInicial` in 3.2 the combobox is not visible until the user opts for manual entry or IA extraction. Decide in 3.2 whether `empleadoInicial` also starts in `manual`.)

## Batch 2: Pure helpers and data

- [x] 2.1 RED/GREEN `svMonthBounds(now)` in `src/utils/svTime.ts` (+test): Dec 31 21:00 SV, Jan 1 05:59Z, Feb leap year. PEL Month boundary.
- [x] 2.2 RED/GREEN `src/services/supabaseChunks.ts` `fetchAllInChunks` (+test): 0, 1000, 2001 rows; error propagates.
- [x] 2.3 RED/GREEN `departamentoFiltro.ts` (+test): `SIN_DEPARTAMENTO`, `clasificarDepartamento`, `pgrstInList` (quotes, commas, `"`/`\`). DEVIATION: lives in `src/utils/departamentoFiltro.ts` (not `emp/`) because the service imports it and services must not import from the UI; later batches import from `utils`.
- [x] 2.4 RED/GREEN `planillaEmpleadosService.getResumenLista` + `getEmpleados` dept filter (+test): `eq` named; Sin `or(is.null,eq.,not.in)`; empty catalog (no `or` added: every employee is Sin); search `or` + Sin both present as TWO separate `or` params (pinned per orchestrator resolution 1).
- [x] 2.5 RED/GREEN `anticiposService.getActivosResumen` (+test): `estado='activo'`, columns, chunked.
- [x] 2.6 RED/GREEN `emp/empleadosResumen.ts` (+test): enPlanilla, fueraDePlanilla, nuevosMes, departamentosActivos order, chip counts per estado, unknown → Sin, soft-deleted absent. PEL KPIs, Filters. (`nuevosMes` counts any estado; soft-deleted rows are excluded by the service query.)
- [x] 2.7 RED/GREEN `emp/anticiposResumen.ts` (+test): $160 / 2 empleados; cuota sum for multiple advances.
- [x] 2.8 RED/GREEN `emp/useEmpleadosResumen.ts` (+test): seq guard, independent errors, `reload`. PEL Advances fail. API: `useEmpleadosResumen({ catalogo, estado, now? })` → `{ resumen, anticipos, resumenError, anticiposError, isLoading, reload }`; changing `estado` recomputes chips without refetching; memoize `catalogo` in the caller.
- [x] 2.9 RED/GREEN store default `{ estado: 'activo' }` (+`planillaEmpleadosStore.test.ts`).

## Batch 3: Layout, modal, actions

- [x] 3.1 RED/GREEN `ownHeader` in `PlanillaLayout.tsx` (flip 1.2). PEL Route-owned header.
- [x] 3.2 RED/GREEN `AnticipoModal` `empleadoInicial` (+test preselected; 1.3 still green). Con `empleadoInicial` el modal arranca en modo manual (el empleado preseleccionado queda visible); el modal no ofrece volver al panel IA, asi que la via IA no se re-ofrece desde ahi.
- [x] 3.3 RED/GREEN extract `hooks/useCompromisosActivos.ts` (+test); switch `EmpleadoDetailView` to it; 1.1 tests green.
- [x] 3.4 RED/GREEN `emp/empleadoRowMenu.ts` + `incidenciaTipos.ts` (+test): admin, preparador, aprobador, inactivo, liquidado; reasons; separator/destructive. PEL Row actions.
- [x] 3.5 RED/GREEN `emp/IncidenciaTipoPanel.tsx` (+test): 9 types, Anticipo callback, others navigate.
- [x] 3.6 RED/GREEN `emp/DarDeBajaModal.tsx` (+test): default Inactivar, Liquidar, warning, success refresh callback, error keeps open. PEL Dar de baja.

## Batch 4: View

- [x] 4.1 RED/GREEN `emp/EmpleadoRowParts.tsx` (+test): avatar, cargo/—, pill colors, —, no code, advance line, menu click does not navigate. PEL Row content.
- [x] 4.2 RED/GREEN `emp/EmpleadosKpis.tsx` + `EmpleadosFiltros.tsx` (+tests): hints, "—"+retry, chip counts, Estado select default, scroll classes.
- [x] 4.3 Rewrite `EmpleadosListView.test.tsx` (RED) then `EmpleadosListView.tsx` (GREEN): PageHeader + `can_create`, filters persist, chip → fetch with dept, menu flows (anticipo modal, chooser, baja), mobile sheet.
- [x] 4.4 RED/GREEN i18n `empleados.lista.*` es/en, real English, plurals (+`emp/empleadosI18n.test.ts`); run `src/config/enLocalePlaceholders.test.ts`. PEL i18n.
- [x] 4.5 Update `e2e/empleados.spec.ts` (heading "Empleados", placeholder, KPI labels, Estado default); remove dead `initials`/`fmtFecha` code; `rg` stale imports.

## TDD Cycle Evidence (B1–B4 + verify fixes)

SAFETY NET = baseline run of the existing tests of a modified file before touching it (`-` = new file, nothing to protect). Test counts are per file at the end of the batch.

| Task | Test file | Layer | SAFETY NET | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 1.1 | `EmpleadoDetailView.test.tsx` (12) | RTL | 12/12 baseline | n/a (characterization) | 12/12 | compromisos cases already multi-case | - |
| 1.2 | `PlanillaLayout.test.tsx` (2) | RTL | - (file had no test) | n/a (characterization, green on old code) | 2/2 | empleados + anticipos routes | - |
| 1.3 | `components/AnticipoModal.test.tsx` (2 characterization) | RTL | - | n/a (characterization) | 2/2 | IA idle panel vs manual form | - |
| 2.1 | `svTime.test.ts` | Unit | existing svTime tests green | failed (no `svMonthBounds`) | passed | SV month boundary 31 dic 21:00 and UTC rollover | `pad2` helper |
| 2.2 | `supabaseChunks.test.ts` | Unit | - | failed (module missing) | passed | exact page, partial page, empty, error | - |
| 2.3 | `departamentoFiltro.test.ts` | Unit | - | failed | passed | null/empty/unknown/known, quoting `"` `\` | - |
| 2.4 | `planillaEmpleadosService.test.ts` | Unit | - | failed | passed | named dept, Sin dept (two `or` pinned), empty catalog, resumen chunked | - |
| 2.5 | `anticiposService.test.ts` | Unit | - | failed | passed | active filter, chunking | - |
| 2.6 | `planillaEmpleadosStore.test.ts` | Unit | existing List tests 5/5 | failed (default filters) | passed | default estado activo | - |
| 2.7 | `empleadosResumen.test.ts` (15) | Unit | - | failed | passed | month boundary, estado-independent KPIs, chips per estado, unknown dept | - |
| 2.8 | `anticiposResumen.test.ts` | Unit | - | failed | passed | spec scenario $160 / 2 employees, paid-off, per-employee cuota | - |
| 2.9 | `useEmpleadosResumen.test.ts` | RTL hook | - | failed | passed | one source fails / both / reload / stale response | B4 verify: setState moved into `.then` (lint) |
| 3.1 | `PlanillaLayout.test.tsx` (2) | RTL | 2/2 (1.2) | empleados case flipped first, failed | passed | anticipos route keeps header | - |
| 3.2 | `AnticipoModal.test.tsx` (5) | RTL | 2/2 (1.3) | 3 new tests failed | passed | other employee, removable, no-prop path unchanged | - |
| 3.3 | `useCompromisosActivos.test.ts` (7) | RTL hook | Detail 12/12 | failed (module missing) | passed, Detail 12/12 | each source alone, source failure, disabled, no employee | unused `useMemo` import removed; Logger mocked |
| 3.4 | `empleadoRowMenu.test.ts` (13) | Unit | - | failed | passed | admin, preparador, aprobador, inactivo, liquidado; reasons; destructive+separator | - |
| 3.5 | `IncidenciaTipoPanel.test.tsx` (5 → 7 after W1) | RTL | - | failed | passed | 9 types, anticipo callback vs navigate, other types | W1: `anticipoDisabledReason` |
| 3.6 | `DarDeBajaModal.test.tsx` (7) | RTL | - | failed | passed | default inactivar, liquidar, warning, success, error keeps open | - |
| 4.1 | `EmpleadoRowParts.test.tsx` (12) | RTL | - | failed | passed | missing cargo/dept/salary, with/without advance, menu click does not navigate | pill-color test via className inequality (no class assertions) |
| 4.2 | `EmpleadosKpis.test.tsx` (10), `EmpleadosFiltros.test.tsx` (10) | RTL | - | failed | passed | loading/error/"—" per source, hints, chips=null, selected chip at count 0 | - |
| 4.3 | `EmpleadosListView.test.tsx` (30 → 34 after W1/W5) | RTL | old List 5/5 | rewritten first against the old view | passed | roles, inactive employee, mobile, errors, persisted filters | jsdom `scrollIntoView` stub |
| 4.4 | `empleadosI18n.test.ts` (7) + `enLocalePlaceholders.test.ts` (4) | Unit | ratchet 4/4 | failed before JSON | passed | es/en parity, plurals, interpolation, no `[EN]` | - |
| 4.5 | `e2e/empleados.spec.ts` | E2E | - | not executed | not executed | - | - |
| W1 | `IncidenciaTipoPanel.test.tsx`, `EmpleadosListView.test.tsx` | RTL | 5/5 + 30/30 | 3 new tests failed | passed | disabled only Anticipos, the other 8 enabled, inactive via the list flow | - |
| W5 | `EmpleadosListView.test.tsx` | RTL | 30/30 | "no fetch while catalog pending" failed | passed | normal dept does not wait; Sin dept fetches with the catalog once loaded | - |

## Batch 5: Verification

- [x] 5.1 `npx vitest run` full (only 'Manzana' fails). (B4: 3190 passed / 1 Manzana)
- [x] 5.2 `npx tsc --noEmit -p tsconfig.app.json` clean.
- [x] 5.3 `npx eslint src/ui/features/planilla src/services src/store src/utils`. (Verify run: no new problems; the 5 remaining are pre-existing in `PlanillaLayout.tsx` and `EmpleadoDetailView.tsx`.)
- [ ] 5.4 Manual QA (humano): header sin selector solo en Empleados; KPIs vs datos; chips + Sin departamento + búsqueda juntos (CONFIRMAR contra la API real que PostgREST une con AND los dos parámetros `or` de nivel superior: búsqueda + Sin departamento; si no, fallback = filtro cliente solo para Sin departamento); línea de anticipo; menú por rol (admin, preparador, aprobador); registrar anticipo; selector de incidencia; Dar de baja en empleado de prueba (no datos reales); móvil 390px; es/en.
