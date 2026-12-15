# Design: Rediseño R7a — Empleados de planilla (lista)

## Technical Approach

Frontend only, on top of R1–R6a primitives. `EmpleadosListView` becomes a thin container; pure helpers compute KPIs, chip counts, advance lines and menu items (unit-tested). Server pagination and the store race guard stay. Two new chunked reads feed the summary. `PlanillaLayout` gets an opt-in `ownHeader` flag. New code lives in `src/ui/features/planilla/empleados/` (`empleados/` below).

## Architecture Decisions

| # | Decision | Alternatives | Rationale |
|---|---|---|---|
| D1 | `RouteMeta.ownHeader: true` only for `/planilla/empleados`; when set, the sticky header block is not rendered. Outlet context and `fetchQuincenas` unchanged | Redesign layout for all routes; CSS hide | Additive, zero impact on ~17 views; selector disappears only here |
| D2 | One summary read `getResumenLista()` → `id, estado, departamento, fecha_ingreso` (non-deleted, chunked 1000) drives all 3 employee KPIs + chip counts via pure `buildEmpleadosResumen` | Reuse `getIndicadores` (4 head counts) + `getEmpleadosPorDepartamento` (active only, trims) | One source, consistent counts across estados; `getIndicadores` stays for the 4 dashboards that use it |
| D3 | `anticiposService.getActivosResumen()` → `empleado_id, monto_total, monto_pagado, monto_cuota` where `estado='activo'`, chunked | `getTodos()` + client filter | Same client-side approach the user approved, but filtered + chunked so the 1000-row cap (saldados accumulate) cannot truncate |
| D4 | Department matching = exact catalog `nombre` (same as today's color map). Null, empty or not-in-catalog → `SIN_DEPARTAMENTO` | Trim/case-insensitive | Chip filter, counts and pill color agree. The catalog passed to the matcher excludes departments with `estado = 'inactivo'`, so employees assigned to an inactive catalog department count and filter as "Sin departamento" (neutral pill). While "Sin departamento" is the persisted filter and the catalog has not loaded yet, the list fetch waits (an empty catalog would otherwise return everyone). |
| D5 | Dept filter server-side: named → `.eq('departamento', n)`; Sin → `.or('departamento.is.null,departamento.eq.,departamento.not.in.(<quoted catalog>)')` via `pgrstInList` (quotes, escapes `"` `\`) | Client-side full list | Keeps pagination/store. Two `or` params (search + Sin) are ANDed by PostgREST; service test pins the shape; manual QA confirms |
| D6 | Store default `filters = { estado: 'activo' }`; view Estado value `'todos'` ⇔ `estado: undefined`; `departamento` and `catalogoDepartamentos` join `EmpleadoFilters` | Separate URL params | Persistence (QA gap #7) already lives in the store |
| D7 | Pure `buildEmpleadoMenuItems({ empleado, canEdit, esOperativo, t })`; `esOperativo` = roles ∩ {admin, preparador_planilla} (mirrors route guards) | Inline JSX | Testable matrix (R4a `lotMenu.ts` precedent) |
| D8 | Incidencia chooser = `SidePanel` listing the 9 types (sidebar label keys); Anticipo → `AnticipoModal`, others `navigate(path)` | Submenu (unsupported by `RowActionsMenu`) | Reuses primitive; R7b adds preselection |
| D9 | `AnticipoModal.empleadoInicial?` seeds `empleadoSeleccionado`; list passes `empleados=[emp]`, active-quincena dates from `useQuincenasStore` + `encontrarQuincenaActiva` | Lazy load all actives | Additive; intent is that employee; no extra query |
| D10 | Extract `useCompromisosActivos(empleadoId, enabled)` from `EmpleadoDetailView` (anticipos, descuentos, horas extra of active quincena + description); detail and `DarDeBajaModal` use it | Duplicate in list | One IMPL-83 rule; detail tests (lines 243-274) are the characterization net |
| D11 | Dar de baja enabled only for `activo`; modal radio Inactivar (default)/Liquidar → `updateEmpleado(id,{estado})` | Allow inactivo→liquidar | Simple, matches "baja" meaning; other transitions stay in profile |
| D12 | KPI/advance failures are independent: summary error → 3 KPIs "—" + retry; advances error → KPI "—", no lines | Global error | Spec "never 0" |

## Data Flow

    mount ─┬─ store.fetchEmpleados(1, q, filters) ──→ getEmpleados (page 20)
           ├─ useEmpleadosResumen ─┬─ getResumenLista ──→ buildEmpleadosResumen(rows, catalog, now, estado)
           │                       └─ getActivosResumen ─→ resumirAnticipos → {saldo, empleados, cuotaPorEmpleado}
           └─ departamentosStore.fetchDepartamentos (catalog + color_key)

    Dar de baja: menu → DarDeBajaModal ─ useCompromisosActivos(id) → warning
                 confirm → updateEmpleado(id,{estado}) → toast → refetch page + resumen + anticipos

`useEmpleadosResumen` uses a sequence guard (R6a `useHomeQuery` pattern) and exposes `reload()`.

## File Changes

| File | Action | Description |
|---|---|---|
| `src/utils/svTime.ts` (+test) | Modify | `svMonthBounds(now)` → `{ start:'YYYY-MM-01', end:'YYYY-MM-DD' }` |
| `src/services/supabaseChunks.ts` (+test) | Create | `fetchAllInChunks(build)` (range 1000 loop) |
| `src/services/planillaEmpleadosService.ts` (+test) | Modify | `getResumenLista`, dept filter, `pgrstInList` |
| `src/services/anticiposService.ts` (+test) | Modify | `getActivosResumen` |
| `src/store/planillaEmpleadosStore.ts` (+test) | Modify | default filters |
| `empleados/empleadosResumen.ts`, `anticiposResumen.ts`, `departamentoFiltro.ts` (+tests) | Create | Pure helpers |
| `empleados/useEmpleadosResumen.ts` (+test) | Create | Loads summary + advances |
| `empleados/empleadoRowMenu.ts`, `incidenciaTipos.ts` (+test) | Create | Menu builder, 9 types |
| `empleados/EmpleadoRowParts.tsx` (+test) | Create | Desktop row, mobile card, advance line, dept pill |
| `empleados/EmpleadosKpis.tsx`, `EmpleadosFiltros.tsx` | Create | 4 StatCards; chips + Estado select + search |
| `empleados/IncidenciaTipoPanel.tsx`, `DarDeBajaModal.tsx` (+tests) | Create | Chooser, baja |
| `hooks/useCompromisosActivos.ts` (+test) | Create | Extracted |
| `EmpleadoDetailView.tsx` | Modify | Use hook |
| `components/AnticipoModal.tsx` (+test) | Modify | `empleadoInicial` |
| `PlanillaLayout.tsx` (+new test) | Modify | `ownHeader` |
| `EmpleadosListView.tsx` (+rewritten test) | Modify | Container |
| `public/locales/{es,en}/common.json` | Modify | `empleados.lista.*` |
| `e2e/empleados.spec.ts` | Modify | Heading "Empleados", new placeholder, KPI labels |

## Interfaces

```ts
export const SIN_DEPARTAMENTO = '__sin_departamento__';
interface EmpleadoFilters { estado?: EstadoEmpleado; departamento?: string; catalogoDepartamentos?: string[] }
interface EmpleadosResumen {
  enPlanilla: number; fueraDePlanilla: number; nuevosMes: number;
  departamentosActivos: string[];               // catalog names, by count desc
  chips: { todos: number; porDepartamento: Record<string, number>; sinDepartamento: number };
}
interface AnticiposResumen { saldoTotal: number; empleados: number; cuotaPorEmpleado: Map<string, number> }
```

## Testing Strategy

| Layer | What | Approach |
|---|---|---|
| Unit | svMonthBounds, resumen, anticipos, dept filter, menu matrix, pgrstInList | Pure vitest, injected `now` |
| Service | query shapes (`eq/or/not.in`, `range` chunks, `estado='activo'`) | Mocked supabase chain |
| Component | Layout flag, row parts, KPIs, chooser, baja modal, AnticipoModal preselect, list container | RTL + `i18nMock`, `waitFor(getBy…)` |
| Characterization | Detail compromisos (existing tests) + list current behavior before rewrite | Run green first |
| E2E | `empleados.spec.ts` updated texts | Not run in CI here; documented |

## Migration / Rollout

No migration. No RLS change.

## Open Questions

- [ ] Confirm PostgREST ANDs search `or` + Sin-departamento `or` against the real API in QA (fallback: client filter for Sin departamento page). Decision (orchestrator): keep the design; service test pins two separate `or` params; manual-QA item 5.4 covers it.
- [x] Hint "N fuera de planilla" and "y N más" wording — accepted (orchestrator).
- [x] Dar de baja only for `activo` (D11) — accepted. Extract `useCompromisosActivos` (D10) — accepted, detail tests are the safety net.

## Apply-time adjustments (B1-B2)

- `departamentoFiltro.ts` lives in `src/utils/` (services cannot import from the UI); the file table above lists it under `empleados/`.
- Empty catalog with "Sin departamento": no `or` is added (everything is outside the catalog).
