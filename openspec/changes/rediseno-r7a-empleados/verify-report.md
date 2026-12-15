# Verification Report

**Change**: rediseno-r7a-empleados
**Version**: spec planilla-empleados-list (delta, new)
**Mode**: Strict TDD (artifact store: hybrid)
**Worktree**: /home/kalevelasquez/Documentos/TEKNERGY/planilla-r7 (uncommitted, diff vs HEAD e025eeb)

---

### Completeness
| Metric | Value |
|--------|-------|
| Tasks total | 27 |
| Tasks complete | 25 |
| Tasks incomplete | 2 (5.3 eslint, 5.4 manual QA) |

- 5.3 is executed by this verification: no new ESLint problems (see Quality Metrics). Task can be ticked.
- 5.4 Manual QA (human) is pending. It includes confirming against the real API that PostgREST ANDs the two top-level `or` params (search + Sin departamento).

---

### Build & Tests Execution

**Type check** (`npx tsc --noEmit -p tsconfig.app.json`): PASSED, exit 0, 0 errors.

**Full tests** (`npx vitest run`, run once): 1 failed / 3190 passed (3191), 263 of 264 files passed. The only failure is the accepted pre-existing `src/utils/excelUtils.test.ts > mapExcelRowToProduct > should map a raw row to a clean product object` ('Manzana'). No transient failures this time.

**Change-related files in isolation** (20 changed/new test files + `EmpleadoDetailView.test.tsx` + `enLocalePlaceholders.test.ts`): 22 files, 195 passed, 0 failed, exit 0. The ratchet test passes.

**Coverage**: not available (no @vitest/coverage-* installed). Skipped, not a failure.

---

### TDD Compliance
| Check | Result | Details |
|-------|--------|---------|
| TDD Evidence reported | FAIL | engram `sdd/rediseno-r7a-empleados/apply-progress` (#795) is prose only. There is no "TDD Cycle Evidence" table (RED/GREEN/TRIANGULATE/SAFETY NET per task). tasks.md notes RED/GREEN per task but not in table form |
| All tasks have tests | OK | Every code task has a test file (20 test files) |
| RED confirmed (tests exist) | OK | 20/20 test files exist |
| GREEN confirmed | OK | all pass on execution (195/195 in isolation, full run green except Manzana) |
| Triangulation adequate | OK | multi-case suites (menu matrix 13, resumen 15, filtros 10, etc.) |
| Safety net for modified files | OK | Task 1.1/1.2/1.3 characterization recorded (Detail 12/12 + List 5/5 baseline; Layout and AnticipoModal characterization tests added before the change) |

**TDD Compliance**: 5/6 (missing evidence table; formal CRITICAL per strict-tdd-verify rule).

### Test Layer Distribution
| Layer | Tests | Files | Tools |
|-------|-------|-------|-------|
| Unit | ~100 | 11 (svTime, departamentoFiltro, supabaseChunks, 3 services, store, empleadosResumen, anticiposResumen, empleadoRowMenu, i18n) | vitest |
| Integration (RTL) | ~95 | 11 (ListView, Kpis, Filtros, RowParts, Panel, DarDeBaja, AnticipoModal, Layout, 2 hooks) | vitest + Testing Library |
| E2E | 0 run | 1 (`e2e/empleados.spec.ts`, updated, not executed) | playwright (not run) |

### Changed File Coverage
Coverage analysis skipped, no coverage tool detected.

### Assertion Quality
| File | Line | Assertion | Issue | Severity |
|------|------|-----------|-------|----------|
| `empleados/EmpleadoRowParts.test.tsx` | 59-62 | `className` of the pill compared with/without color | Implementation coupling (CSS classes). Intent is "color from catalog vs neutral" | WARNING (minor) |
| `empleados/EmpleadosFiltros.test.tsx` | chips scroll test | only asserts the `data-testid="empleados-chips-scroll"` container exists | Does not assert the horizontal-scroll behavior (overflow class) the spec requires | WARNING (minor) |
| `services/planillaEmpleadosService.test.ts` | 44, 53, 67, 68 | `toEqual([])` on `or`/`eq` calls | Have companion non-empty tests (Sin departamento tests), OK | none |

No tautologies, no ghost loops (all `for`/`each` loops iterate fixed non-empty arrays), no assertion-less tests. Mock/assertion ratio healthy (ListView 11 mocks vs 58 expects; DarDeBaja 5 vs 17).

**Assertion quality**: 0 CRITICAL, 2 WARNING (minor).

### Quality Metrics
**Type Checker**: no errors.
**Linter** (`npx eslint` on 41 changed/new .ts/.tsx + e2e/empleados.spec.ts): 5 problems, ALL pre-existing and unchanged vs HEAD (compared with `git show HEAD:path | eslint --stdin`):
- `EmpleadoDetailView.tsx:666` no-explicit-any (HEAD: :704, same error; the file got shorter by the extraction).
- `PlanillaLayout.tsx` :55 react-refresh/only-export-components (HEAD :53), :92 exhaustive-deps warning (HEAD :90), :102 and :103 no-explicit-any (HEAD :100/:101).
No new errors in new files (`empleados/*`, hooks, services, utils clean).

---

### Spec Compliance Matrix

| Requirement | Scenario | Test | Result |
|-------------|----------|------|--------|
| Route-owned header | Empleados owns its header | `EmpleadosListView.test.tsx > header > un solo H1 con eyebrow y descripcion, y las dos acciones...` + `PlanillaLayout.test.tsx > /planilla/empleados es dueno de su header...` | COMPLIANT (two tests, split across layout and view) |
| Route-owned header | Other routes unchanged | `PlanillaLayout.test.tsx > /planilla/anticipos renderiza titulo y selector` | COMPLIANT (only 1 of ~17 routes sampled; see suggestion) |
| Route-owned header | No create permission | `EmpleadosListView.test.tsx > sin can_create no aparece ninguna de las dos acciones` | COMPLIANT |
| KPIs | Month boundary in SV time | `svTime.test.ts > svMonthBounds > 21:00 SV del 31 dic...` + `empleadosResumen.test.ts > cuenta ingresos del mes calendario SV (2027-01-01T03:00Z...)` | COMPLIANT |
| KPIs | Advance balance ($160, 2 empleados) | `anticiposResumen.test.ts > escenario del spec: 200/50 pagado (A) y 10/0 (B)...` + `EmpleadosKpis.test.tsx > hint de Anticipos` | COMPLIANT |
| KPIs | Advances fail | `EmpleadosKpis.test.tsx > si fallan los anticipos...`, `useEmpleadosResumen.test.ts > si fallan los anticipos...`, `EmpleadosListView.test.tsx > si fallan los anticipos las filas no muestran linea` | COMPLIANT |
| KPIs | (rule) failed source shows "—" + retry, never 0; independent of quincena/filters; soft-deleted excluded | `EmpleadosKpis.test.tsx > si falla el resumen...`; `empleadosResumen.test.ts > los KPIs no dependen del filtro Estado`; `planillaEmpleadosService.test.ts > getResumenLista` pins `deleted_at is null` | COMPLIANT |
| Filters | Department chip | `EmpleadosListView.test.tsx > elegir el chip de un departamento vuelve a pedir la pagina 1 con ese departamento` + service `eq('departamento')` test | COMPLIANT (server-side shape pinned; real API not exercised) |
| Filters | Unknown department | `empleadosResumen.test.ts > desconocido, null y vacio caen en Sin departamento`, `departamentoFiltro.test.ts`, service `or(... not.in ...)` test | COMPLIANT |
| Filters | Default estado | `planillaEmpleadosStore.test.ts > el estado inicial filtra por estado activo`, `EmpleadosListView.test.tsx > al montar pide la pagina 1 con ... activo`, `EmpleadosFiltros.test.tsx > select de Estado` | COMPLIANT |
| Filters | (rule) chips counts follow Estado not search; persist across profile nav; chips scroll | `empleadosResumen.test.ts > conteos de chips segun Estado`; `EmpleadosListView.test.tsx > busqueda y filtros guardados sobreviven...`; `EmpleadosFiltros.test.tsx > viven dentro de un contenedor con scroll horizontal` | PARTIAL (scroll only asserts container presence) |
| Row content | Advance line | `EmpleadoRowParts.test.tsx > con anticipo activo muestra "Anticipo activo - cuota de $X"` + ListView row test | COMPLIANT |
| Row content | Missing salary | `EmpleadoRowParts.test.tsx > sin cargo, departamento, sueldo (null) muestra guion` | COMPLIANT |
| Row content | (rule) no code shown, pill color/neutral/"—" | `EmpleadoRowParts.test.tsx > no muestra el codigo`, `el pill... cambia de aspecto` | COMPLIANT |
| Row actions | Aprobador | `EmpleadosListView.test.tsx > aprobador de planilla (solo ver)...`, `empleadoRowMenu.test.ts > aprobador...` | COMPLIANT |
| Row actions | Registrar anticipo | `EmpleadosListView.test.tsx > Registrar anticipo abre el modal con ese empleado...` + `al guardar el anticipo se cierra el modal y se recarga el resumen` | COMPLIANT |
| Row actions | Incidencia chooser | `EmpleadosListView.test.tsx > Registrar incidencia abre el selector; Horas extra navega...`, `IncidenciaTipoPanel.test.tsx` | COMPLIANT |
| Row actions | (rule) disabled items show reason; "Dar de baja" only for activo; mobile sheet | `empleadoRowMenu.test.ts` matrix (admin/preparador/aprobador/inactivo/liquidado), `EmpleadosListView.test.tsx > empleado inactivo...`, `movil: tarjetas con menu en hoja inferior` | COMPLIANT (but see W1: chooser bypass) |
| Dar de baja | Inactivate with commitments | `DarDeBajaModal.test.tsx > con compromisos muestra la advertencia` + `confirmar con la opcion por defecto inactiva...` + `EmpleadosListView.test.tsx > Dar de baja abre el modal; al terminar refresca...` | PARTIAL (the warning and the default-inactivate are proven in separate tests, never in one flow; "leaves the Activos list" is proven only as a refetch call with `estado: 'activo'`) |
| Dar de baja | Liquidar | `DarDeBajaModal.test.tsx > elegir Liquidar y confirmar liquida` | COMPLIANT |
| Dar de baja | (rule) failure toasts and keeps modal open; "Eliminar" absent | `DarDeBajaModal.test.tsx > si falla: toast..., modal sigue abierto`; no delete item in menu matrix | COMPLIANT |
| AnticipoModal preselection | Existing usage | `AnticipoModal.test.tsx > sin empleadoInicial (caracterizacion)` (2 tests); AnticiposView untouched (git status) | COMPLIANT |
| AnticipoModal preselection | (rule) with `empleadoInicial` preselected | `AnticipoModal.test.tsx > con empleadoInicial` (3 tests) | COMPLIANT |
| i18n | English | `empleadosI18n.test.ts > el encabezado es Empleados/Employees y el chip...`, no-`[EN]`, plural keys, same key sets; `enLocalePlaceholders.test.ts` | COMPLIANT (JSON-level; no render with lng=en) |

**Compliance summary**: 20/22 fully COMPLIANT, 2 PARTIAL (chips scroll, inactivate-with-commitments flow), 0 FAILING, 0 UNTESTED.

---

### Correctness (Static, structural evidence)
| Requirement | Status | Notes |
|------------|--------|-------|
| Route-owned header | Implemented | `PlanillaLayout.tsx:17,26,105,123,175`: `ownHeader` flag only on `/planilla/empleados`; route lookup is exact `pathname` match (`:100`) so `/planilla/empleados/:id` and `/nuevo` keep the shared header exactly as before. Other 17 routes: `!ownHeader` is `true` so JSX identical; outlet context and `fetchQuincenas` untouched |
| KPIs | Implemented | `empleadosResumen.ts`, `anticiposResumen.ts`, `EmpleadosKpis.tsx`, `useEmpleadosResumen.ts`; independent errors, "—" never 0 |
| Filters | Implemented | `EmpleadosFiltros.tsx`, `departamentoFiltro.ts`, `planillaEmpleadosService.ts:138-148`; store default `{estado:'activo'}` |
| Row content | Implemented | `EmpleadoRowParts.tsx`; code never rendered |
| Row actions | Implemented with gap | `empleadoRowMenu.ts`; see W1 |
| Dar de baja | Implemented | `DarDeBajaModal.tsx`; enabled only for `activo` (`empleadoRowMenu.ts:25,32`) |
| AnticipoModal preselection | Implemented | `AnticipoModal.tsx:65,75,80,85` additive, optional prop |
| i18n | Implemented for new keys | see W2 about reused legacy `[EN]` keys |

---

### Coherence (Design)
| Decision | Followed? | Notes |
|----------|-----------|-------|
| D1 ownHeader | Yes | additive, only one route |
| D2 single summary read + pure builder | Yes | `getResumenLista` chunked; `getIndicadores` untouched |
| D3 `getActivosResumen` filtered+chunked | Yes | `anticiposService.ts:67-79` |
| D4 exact-name department matching | Yes | `clasificarDepartamento`; note catalog excludes `estado==='inactivo'` departments (see S2) |
| D5 server-side dept filter, two `or` params | Yes | pinned by service test; real-API AND behavior still to confirm in manual QA 5.4 |
| D6 store default `{estado:'activo'}`, `'todos'` <=> undefined | Yes | |
| D7 pure `buildEmpleadoMenuItems`, esOperativo = admin/preparador | Yes | |
| D8 incidence chooser SidePanel | Yes | 9 types, Anticipo opens modal |
| D9 `empleadoInicial` | Yes (accepted deviation: starts in manual mode, IA path not offered) | |
| D10 `useCompromisosActivos` extracted | Yes | Detail view migrated, 12 detail tests still green |
| D11 Dar de baja only for activo | Yes in menu; chooser bypass for Anticipo (W1) | |
| D12 independent KPI/advance failures | Yes | |
| File table | Deviation (accepted) | `departamentoFiltro.ts` lives in `src/utils`; also `incidenciaTipos` has no dedicated test file (covered in `empleadoRowMenu.test.ts`) |

---

### Issues Found

**CRITICAL** (must fix before archive):
1. Strict-TDD formal: engram `sdd/rediseno-r7a-empleados/apply-progress` (#795) has no "TDD Cycle Evidence" table (RED/GREEN/TRIANGULATE/SAFETY NET). The strict-tdd-verify rule says CRITICAL. This is a documentation fix, not a code defect: all 20 test files exist and pass (195/195 in isolation, full run green except the accepted Manzana). Remedy: have the apply agent (or the orchestrator) add the table to apply-progress and tasks.md, then re-evaluate this verdict.

**WARNING** (should fix):
1. W1 - Aprobador/estado gating bypass through the incidence chooser: `EmpleadosListView.tsx:303` (`onAnticipo`) opens `AnticipoModal` for ANY employee selected via "Registrar incidencia" > "Anticipos", including `inactivo`/`liquidado`. The "Registrar anticipo" menu item is correctly disabled for non-active employees (`empleadoRowMenu.ts:31`) but the chooser skips that rule. Role gating is fine (the chooser itself requires `esOperativo`). The spec requires Registrar anticipo only for `activo`. No test covers it. Options: disable/hide the Anticipo row in `IncidenciaTipoPanel` for non-active (needs a prop), or make the chooser navigate to `/planilla/anticipos` for non-active.
2. W2 - English UI is only partly English: the new list reuses pre-existing `empleados.*` keys whose en value is still an `[EN] <Spanish>` placeholder, so with lng=en users see Spanish text prefixed `[EN]` for: "New employee" button (`empleados.new_employee`, en/common.json:169), table headers (`table_*`, :175-180, used at `EmpleadosListView.tsx:264-269`), status badges (`filter_active/inactive/liquidado`, :165-167, used at `EmpleadoRowParts.tsx:25-27`), empty/error/load-more states (`no_employees*`, `error_cargar`, `load_more`, :181-186, used at `EmpleadosListView.tsx:212,227,229,246`), baja toast/errors (`toast_estado_actualizado`, `error_cambiar_estado`, :205-207, `DarDeBajaModal.tsx:37,41`) and the commitments banner (`warning_*`, :250-255, `DarDeBajaModal.tsx:82`). The spec's i18n requirement ("all NEW strings real English") is met and the ratchet passes (the `empleados` namespace is on the debt list), but the spec scenario intent (English user sees English page) is only true for header, KPIs, filters, menu and dialogs. Recommend translating these ~20 reused keys (or declaring it accepted debt).
3. W3 - Manual QA (task 5.4) pending, including the PostgREST two-`or` AND confirmation (`planillaEmpleadosService.ts:141-145`; fallback documented). Until then "search + Sin departamento" is verified only at call-shape level.
4. W4 - Spec scenario "Inactivate with commitments" is not proven as one flow (warning shown, default inactivar, row leaves Activos list are three separate unit/integration assertions; `DarDeBajaModal` is mocked in the list test). Low risk.
5. W5 - Transient wrong result on remount with persisted "Sin departamento": `EmpleadosListView.tsx:75-93` builds `filters` with `catalogoDepartamentos = catalogo` while the catalog store may still be empty on first render. The service then adds no `or` (`planillaEmpleadosService.ts:143`) and returns every employee of that Estado until the catalog loads and the effect refetches. Self-corrects, but flashes unfiltered rows. Consider gating the fetch until the catalog is loaded when `departamento === SIN_DEPARTAMENTO`.
6. W6 - Test quality (minor): `EmpleadoRowParts.test.tsx:59-62` asserts via `className` difference (implementation coupling); `EmpleadosFiltros.test.tsx` chips-scroll test only checks the container exists, not that it scrolls.

**SUGGESTION** (nice to have):
1. S1 - `PlanillaLayout.test.tsx` samples only `/planilla/anticipos` as "unchanged". A table-driven test over the `ROUTES` paths asserting the title + selector (for `showQuincena` routes) would lock the "~17 routes unchanged" guarantee, since the layout has no per-route tests.
2. S2 - `EmpleadosListView.tsx:76` excludes catalog departments with `estado==='inactivo'` from `catalogo`, so employees assigned to an inactive catalog department count and filter as "Sin departamento" with a neutral pill. Spec says "not in the catalog". Confirm this is intended and document in design D4.
3. S3 - `src/utils/svTime.ts:46` lost a space in the existing `svDayBounds` doc comment ("SV:`end`") while inserting `svMonthBounds`; cosmetic.
4. S4 - `EmpleadosFiltros.tsx:51` adds a new `eslint-disable-next-line react-hooks/exhaustive-deps` (the memo depends on `k`, a closure over `t`). Could compute labels with `t` directly to avoid the disable.
5. S5 - Tick task 5.3 in tasks.md (verified clean of new problems) and note the file-table deviation for `departamentoFiltro.ts` is already recorded under "Apply-time adjustments".

### e2e consistency
`e2e/empleados.spec.ts` (not executed here) is consistent with the UI: H1 "Empleados" (single H1 from `PageHeader`), KPI labels "En planilla", "Por departamento", "Anticipos activos", "Nuevos" match `empleados.lista.kpis.*` es values, the Estado `<select aria-label="Estado">` defaults to `activo`, search placeholder text is unchanged, and the first data row is still `getByRole('row').nth(1)` on desktop. The back link `getByRole('link', { name: 'Empleados' })` is on the detail page and unaffected.

---

### Verdict
**FAIL (formal, process-only)** under the strict-TDD rule (missing TDD Cycle Evidence table). Technically the implementation is **PASS WITH WARNINGS**: full suite green except the accepted Manzana, tsc clean, no new lint, all spec scenarios have passing tests (2 partial), and all design decisions were followed. Fix the evidence table and consider W1 and W2 before archive.
