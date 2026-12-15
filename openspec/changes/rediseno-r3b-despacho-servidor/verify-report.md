## Verification Report

**Change**: rediseno-r3b-despacho-servidor
**Version**: delta specs (order-dispatch-transitions, admin-dispatch-board, admin-orders-list)
**Mode**: Strict TDD (SQL adapted: self-verifying DO blocks, never executed locally)

---

### Completeness
| Metric | Value |
|--------|-------|
| Tasks total | 33 |
| Tasks complete | 29 + 4.1 + 4.2 (marked [x] by this verification) = 31 |
| Tasks incomplete | 3 (4.3, 4.4, 4.5: all USER actions) |

4.3 PRE-DEPLOY (blocking), 4.4 manual QA, 4.5 post-deploy SQL are pending for the user (see below).

---

### Build & Tests Execution

**Typecheck** (`npx tsc --noEmit -p tsconfig.app.json`): PASSED, exit 0, no output.

**Tests** (`npx vitest run`): 2508 passed / 1 failed / 0 skipped. Test Files 1 failed | 198 passed (199). Exit 1.
```
FAIL src/utils/excelUtils.test.ts > excelUtils - Excel Parsing (CA1) > mapExcelRowToProduct > should map a raw row to a clean product object  (accepted pre-existing 'Manzana')
```
Matches the orchestrator's run exactly.

**eslint** on touched/new .ts/.tsx files: 12 problems (9 errors, 3 warnings), exit 123. ALL pre-existing: re-linted the HEAD version of each of the 4 files with problems (`git show HEAD:f | eslint --stdin`) and got the identical set (useCanApproveOrders.test.tsx 1 any; useCanApproveOrders.ts 2 exhaustive-deps; orderService.ts 2 any (was 710/713, now 733/736, `git blame` = commit 7e6f91d, not this change); OrderDetailView.tsx 6 any + 1 warning, line numbers shifted only). Zero new problems on changed lines. Other touched files lint clean.

**Coverage**: not run (no threshold configured).

---

### TDD Compliance
| Check | Result |
|-------|--------|
| TDD evidence table in apply-progress | Yes (Batch 1 SQL-adapted, Batch 2, Batch 3) |
| RED observed before GREEN (TS) | Yes for 2.1-2.6, 3.1-3.5, 3.7-3.10 (failure counts recorded). 3.6 GREEN-on-arrival, declared as characterization (path already existed): acceptable |
| SQL "tests" | DO blocks designed from spec scenarios before bodies; GREEN never executed |
| Triangulation | Present (it.each over codes/statuses, matrix cases) |

### Test Layer Distribution
| Layer | Where |
|-------|-------|
| SQL catalog + behavior | migration DO blocks (deploy-time) |
| Unit | orderService.dispatch.test.ts, dispatchParams.test.ts, orderRowActions.test.ts, useCanApproveOrders.test.tsx, useDispatchActions.test.tsx, useDispatchSelectedOrder.test.tsx |
| Integration (RTL) | DispatchPanel.test.tsx, DispatcherDashboard.{board,realtime,characterization,mobile}.test.tsx, OrderListView.dispatch.test.tsx, OrderDetailView.dispatch.test.tsx, dispatchI18n.test.ts, ordersListI18n.test.ts |

---

### SQL static verification (migration 20261225090000 + rollback)

Legend: COMPLIANT-STATIC = mapped to a self-verifying assertion that first executes at deploy.

| Item | Evidence | Result |
|------|----------|--------|
| 4 functions: DEFINER, `search_path = public, pg_temp`, `#variable_conflict use_column` | L85-91, 140-146, 192-198, 243-249; catalog L371-381, L431 | OK |
| Gate order: `assert_internal_user()` -> `has_permission` (42501) -> NULL check (22023) -> FOR UPDATE -> WA004 -> WA001 -> guarded UPDATE + ROW_COUNT | L98-128 (start), 152-179, 204-231; catalog position checks L399-411, L435-442 | OK |
| Gates: start/confirm `despacho.edit`, cancel `despacho.delete`, assign `pedidos.approve` | L99, 153, 205, 262 | OK, matches design |
| Single UPDATE of `public.orders`, no `products`/`web_order_op`/`_metadata` | bodies read; catalog L413-429. Comments in bodies contain none of those words | OK |
| start: `handled_by = COALESCE(handled_by, auth.uid())`, `shipped_at = now()` | L121-123 | OK |
| confirm: `delivered_at = now()`; cancel: status only | L172-174, L224-226 | OK |
| assign: dedup + `ORDER BY o.id FOR UPDATE`, per-order sub-block `EXCEPTION WHEN OTHERS` -> SQLSTATE, NULL only on Approved, same dispatcher = ok without UPDATE, role `&&` regex + `coalesce(is_active,true)` + same tenant -> WA006 | L286-329 | OK |
| Grants | `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role; GRANT ... TO authenticated` x4 (L134-135, 185-186, 237-238, 335-336); catalog has_function_privilege + aclexplode PUBLIC L384-394 | OK |
| M1 ctid idempotency (not dependent on audit) | `v_ctid tid` L552, capture L890, assert L899-900 | present, correct (FOR UPDATE does not create a tuple version) |
| M2 stock assertions by delta; F0 stock check NOTICE-only | L749-752, E7 L838, S7, C4, K2/K4/K6/K8, L7 | present |
| M3 skip decided up front via `has_table_privilege(current_user,'auth.users','INSERT')`; no handler around auth.users insert; outer `WHEN OTHERS` fatal | L646-649, L661-665, L961-963 | present |
| M4 global `store_enabled=false` inside `IF v_ready`, reverted by ZZ001 | L651-658 (comment explains handle_new_user) | present |
| M5 `FOR SHARE` on the validated dispatcher profile + catalog check | L274-281, catalog L494-496 | present; FOR SHARE in an EXISTS sub-SELECT is valid plpgsql/SQL |
| M6 `p_order_id IS NULL` -> 22023 after permission, before lock; B5/B6 cases | L102-104, 156-158, 208-210, B5/B6 L788-791, catalog L435-442 | present |
| M7 CONCURRENCIA header, S5/C3 labelled SECUENCIAL | L44-47, L848, L858 | present |
| M8 catalog regexes re-checked | re-read independently: `update\s+public\.` count = 1 per body; `FOR UPDATE` first occurrence precedes the UPDATE in every body; `FOR SHARE` does not match `FOR UPDATE` | OK |
| M9 audit assertions informational only (`R3B VERIFY AVISO`) | L902-906, L946-952, both under `IF v_aud` | present. Residual: those SELECTs use `audit_log.resource_type/resource_id/action/user_id/new_values`; columns confirmed in migrations 20260317000001/2/3, so low risk |
| Trigger semantic behind stock assertions | `recover_inventory_on_cancellation` (20260311030000): restores on `NEW=Cancelled AND OLD IN (Approved, In Preparation, Delivered)`, `AFTER UPDATE OF status`; so oP2 In Prep cancel = +2 and oA3 = +3 are right | OK |
| REPLICA IDENTITY FULL on orders | 20260320180000_enable_orders_realtime.sql:9 (and orders in `supabase_realtime`) | OK. NB: `payload.new` always carries the full row, so the tenant guard does not even depend on it |
| Rollback | 4x `DROP FUNCTION IF EXISTS` with the same signatures, `$down_verify$` via `to_regprocedure`, lock_timeout, OJO note (schema_migrations row, revert front first / 42883) | OK |
| Dollar quoting / flow | `$$` pairs, `$zz$` helpers, `$verify_*$` balanced; single BEGIN/COMMIT; every write inside the ZZ001 sub-block; only `set_config('request.jwt.claims','',true)` outside | OK |
| Migration is additive | only CREATE OR REPLACE FUNCTION + REVOKE/GRANT + DO blocks; no table/policy/trigger DDL | OK |

No defects found in the SQL on this read. It remains UNEXECUTED (first run = deploy transaction; whole file rolls back on failure).

---

### Spec Compliance Matrix

#### order-dispatch-transitions (SQL = COMPLIANT-STATIC)

| Requirement | Scenario | Evidence | Result |
|---|---|---|---|
| Common contract | Anonymous caller | catalog has_function_privilege anon=false + PUBLIC aclexplode; behavior P1 | COMPLIANT-STATIC |
| Common contract | Cross-tenant order | T1, T3, T4, L3 | COMPLIANT-STATIC |
| Common contract | Unknown order | T2, L4 | COMPLIANT-STATIC |
| Start | Unassigned order | S1, S2 (shipped_at pre-set 2000-01-01 then `= now()`) | COMPLIANT-STATIC |
| Start | Assigned dispatcher preserved | S3, S4 | COMPLIANT-STATIC |
| Start | Concurrent start | S5/S6 sequential WA001 + catalog FOR UPDATE order + guarded WHERE/ROW_COUNT; a real race cannot run in one session | PARTIAL (design-level, documented in header) |
| Start | Wrong state | E1 x5, E5, E6 | COMPLIANT-STATIC |
| Start | Permission denied | P3, B6, P6 | COMPLIANT-STATIC |
| Confirm | Deliver | C1, C2 | COMPLIANT-STATIC |
| Confirm | Deliver from Approved | E2 | COMPLIANT-STATIC |
| Confirm | Double confirm | C3 sequential | PARTIAL (same caveat) |
| Cancel | Cancel restores stock | K1/K2 (+3), K5/K6 (+2) by delta | COMPLIANT-STATIC |
| Cancel | Already cancelled | K3/K4, K7/K8, E3 | COMPLIANT-STATIC |
| Cancel | Despachador cannot cancel | P4 | COMPLIANT-STATIC |
| Assign | Assign | A1-A3 | COMPLIANT-STATIC |
| Assign | Reassign in preparation | A6/A7 | COMPLIANT-STATIC |
| Assign | Unassign in Approved | A10/A11 | COMPLIANT-STATIC |
| Assign | Unassign in preparation rejected | A8/A9 | COMPLIANT-STATIC |
| Assign | Invalid dispatcher | D1-D6 | COMPLIANT-STATIC |
| Assign | Partial bulk | L1-L7 | COMPLIANT-STATIC |
| Assign | Limits and permission | B1-B4, P3/P4 | COMPLIANT-STATIC |
| Assign | Idempotent | A4/A5 (ctid strict) | COMPLIANT-STATIC |
| Scope | Generic cancel untouched | `orderService.dispatch.test.ts > cancelOrder (resto de pantallas) NO cambia` (passed); `useOrderActions` still calls `orderService.cancelOrder` | COMPLIANT (UT) |
| Scope | Catalog check | catalog block A | COMPLIANT-STATIC |

#### admin-dispatch-board (UT passed in this run)

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Card actions | Menu order Approved / Confirmar entrega first | pre-existing R3a dispatchActions/board suite (unchanged, green) | COMPLIANT |
| Card actions | Cancel gated | `board > cancel is gated by despacho.can_delete (canDispatchCancel), NOT by the role name` | COMPLIANT |
| Card actions | View-only user | `board > without despacho.can_edit (view-only) the workflow actions are hidden...` | COMPLIANT |
| Card actions | Whoever starts handles / Assigned preserved | server: SQL S2/S4; UT `useDispatchActions > start: calls the service with the order id only (server stamps the actor)` | COMPLIANT (UT) + STATIC |
| Card actions | Confirm delivery / Start dismissed | `board > In Preparation: "Confirmar entrega"...`, `dismissing the ConfirmModal does not call the service` | COMPLIANT |
| Card actions | Cancel on changed status | `useDispatchActions > stale on cancel...` | COMPLIANT (SPEC DRIFT C3: wording) |
| Card actions | Start on changed status (awaited refetch) | `useDispatchActions > onStale is AWAITED: toast -> await onStale -> resolves`; `board > stale write: warning toast and the board is refetched` | COMPLIANT (C3) |
| Card actions | Permission denied by server | `useDispatchActions > it.each(... forbidden -> i18nKey)`; `orderService.dispatch > toDispatchError 42501` | COMPLIANT |
| Card actions | Action failure | `useDispatchActions > generic failure: error toast, no onStale`; `board > a failed action does NOT refresh the sidebar badge` | COMPLIANT |
| Side panel | Dispatcher read-only without permission | `DispatchPanel > without canAssign: read-only text`; `board > without pedidos.approve (despachador): read-only, no select` | COMPLIANT |
| Side panel | Dispatcher editable | `DispatchPanel > choosing a dispatcher calls onAssignDispatcher`; `board > choosing a dispatcher calls assignDispatcher([id], d) and then refetches` | COMPLIANT |
| Side panel | Unassign only in Approved | `DispatchPanel > In Preparation: no "sin despachador" option` | COMPLIANT |
| Side panel | Read-only on closed orders | `DispatchPanel > Delivered/Cancelled/Pending: read-only text` | COMPLIANT |
| Side panel | Assign stale | `board > stale on assign (WA001)...`; `useDispatchActions > item WA001: stale warning + awaited onStale` | COMPLIANT (C3) |
| Side panel | Maps/Contact/Missing data/No photo | pre-existing R3a tests (unchanged, green) | COMPLIANT |
| Search/filters | Reversed range rejected (toolbar) | pre-existing toolbar behavior | COMPLIANT (unchanged) |
| Search/filters | Reversed range in URL | `dispatchParams > rango invertido: se intercambian` | COMPLIANT vs design; SPEC DRIFT C1 |
| Search/filters | other scenarios | unchanged R3a | COMPLIANT |
| URL params | Unknown pedido | `useDispatchSelectedOrder > pedido desconocido: toast dispatch.panel.notFound + removePedido`; `board > unknown pedido...` | COMPLIANT |
| URL params | Draft deep link | `useDispatchSelectedOrder > it.each(Draft, Pending)`; `orderService.dispatch > S2 solo estados de Despacho` | COMPLIANT (C4) |
| URL params | Cancelled deep link | `board > a Cancelled order opens read-only`; `useDispatchSelectedOrder > pedido Cancelled...` | COMPLIANT |
| URL params | Pending deep link (spec: opens read-only) | same it.each: NOT FOUND instead | DEVIATION by decision, SPEC DRIFT C2 |
| Realtime | Cancellation toast / Open panel cancelled | `realtime > a remote cancellation toasts...`, `cancelling the order that is OPEN closes the panel...` | COMPLIANT |
| Realtime | (extra, S3) other-tenant payload ignored | `realtime > S3: a payload from ANOTHER tenant is ignored` | COMPLIANT |
| Access control | Despachador role | `board > without pedidos.approve (despachador)`, `useCanApproveOrders > matriz custom` | COMPLIANT |
| Access control | Custom tenant matrix | `board > a user with canDispatchCancel sees Cancelar whatever the role name is` | COMPLIANT |
| Access control | UI gate bypassed | SQL P3 (42501) | COMPLIANT-STATIC |
| Access control | No permission | unchanged | COMPLIANT |

#### admin-orders-list

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Row actions | Menu order / Legacy / Multi-role / No approve / Status gating / Ver en Despacho | `orderRowActions.test.ts` (incl. `Approved: Enviar a preparacion requiere canDispatchEdit`, `viewDispatch sigue en canDispatch`) | COMPLIANT |
| Row actions | Start preparation stale | `OrderListView.dispatch > WA001 (stale): toast i18n amigable (no texto crudo) y la lista se refresca` | COMPLIANT (C3) |
| Row actions | Start preparation denied | `OrderListView.dispatch > 42501: toast de permiso i18n, nunca err.message` | COMPLIANT |

**Compliance summary**: 24 SQL scenarios: 22 COMPLIANT-STATIC/UT + 2 PARTIAL (real concurrency, unavoidable). TS scenarios: all COMPLIANT by passing tests; 2 are intentional DEVIATIONS (C1, C2) documented below.

---

### SPEC DRIFT (design / orchestrator decision wins; specs NOT edited, fix before archive)

**C1 - Reversed range in URL** (`specs/admin-dispatch-board/spec.md`, Requirement "Search, filters and order"). Replace scenario:
```
#### Scenario: Reversed range in URL
- GIVEN `/despacho?desde=2026-12-20&hasta=2026-12-10`
- WHEN it loads
- THEN the range is normalized by swapping the bounds (desde=2026-12-10, hasta=2026-12-20) and applied
```
and append to the requirement text: "A reversed range read from the URL MUST be normalized by swapping desde and hasta (it is not rejected)."

**C2 - Pending deep link / Cancelled read-only** (Requirement "URL parameters"). Replace the last two sentences with: "If the `pedido` order is not found, not accessible, or its status is Draft or Pending (not Despacho states), the panel MUST NOT open, an info toast MUST be shown and `pedido` MUST be removed from the URL with history replace. An existing, accessible Cancelled order not on the board MUST open read-only with no workflow actions." Replace scenario "Cancelled or Pending deep link" with two scenarios:
```
#### Scenario: Cancelled deep link
- GIVEN `?pedido=<id>` for an existing Cancelled order not on the board
- WHEN it loads
- THEN the panel opens read-only without footer workflow actions

#### Scenario: Pending deep link
- GIVEN `?pedido=<id>` for a Pending order
- WHEN it loads
- THEN it is treated as not found: no panel opens, the info toast is shown and `pedido` is removed (replace)
```
Also fix the "(Previously: ...)" line accordingly.

**C3 - Stale copy** (Requirement "Card actions menu", scenarios "Cancel on changed status", "Start on changed status", "Assign stale"; admin-orders-list Requirement "Row actions menu" + scenario "Start preparation stale"). Replace every `"cambió de estado" toast/message` with `the neutral stale toast (dispatch.errors.stale: "Este pedido cambió mientras lo veías. Actualizamos los datos.")`. Tests assert the i18n key, not the text.

**C4 - Draft deep link** (Requirement "URL parameters", scenario "Draft deep link"). Replace with:
```
#### Scenario: Draft deep link
- GIVEN `?pedido=<id>` for a Draft order
- WHEN it loads
- THEN the order is not fetched for Despacho (status filter), so it is treated as not found: no panel opens, the same info toast as an unknown `pedido` (dispatch.panel.notFound) is shown and `pedido` is removed (replace)
```
Additional minor drift (not in the C list): `dispatch.confirm.startMessage` copy changed (no longer "you will be the dispatcher" but "if it has no dispatcher, you will be assigned"); not specified, harmless.

---

### Correctness (Static)
| Requirement | Status | Notes |
|---|---|---|
| 4 RPCs | Implemented | see SQL table |
| Front/back contract: RPC names `start_order_preparation`, `confirm_order_delivery`, `cancel_dispatch_order`, `assign_order_dispatcher` | Consistent | orderService.ts:812, 818, 838, 880 match the migration; no other caller of those names |
| Param names `p_order_id` / `p_order_ids` / `p_dispatcher_id` | Consistent | orderService.ts:812/818/838/881-882 vs migration signatures |
| Return shapes | Consistent | single-order RPCs return text (front ignores data); assign returns jsonb `[{id,ok,code,order_number}]` mapped to `AssignResultItem {id,ok,code,orderNumber}` |
| Error codes -> `toDispatchError` | Consistent | WA001->stale, 42501->forbidden, WA004->notFound, WA006->invalidDispatcher, 22023->`dispatch.errors.assign`, other (incl. raw 40P01/55P03/23xxx per-order codes) -> generic; per-order codes in assign go through the same mapper |
| i18n keys es+en | Present | errors.{forbidden,notFound,invalidDispatcher,assign,generic}, success_assigned/unassigned, panel.assignLabel, neutral stale: es + real en; `dispatchI18n.test.ts` parity passes. `dispatch.panel.notFound` pre-existing |
| No new `[EN]` | OK | none in the locale diff (the 2171 existing `[EN]` live in other namespaces, e.g. customers header at en/common.json:95, untouched) |
| Role-name gating for dispatch actions | Removed | DispatcherDashboard uses `canDispatchEdit`/`canDispatchCancel`/`canApprove` (`getUserRoles`/`ROLES` removed). Remaining role-name uses are NOT dispatch actions: `dispatcherCandidates.ts` (candidate filter, mirrors server WA006 role set), `OrderListView.tsx:70` and `OrderDetailView.tsx:102-109` (generic cancel, out of scope) |
| Raw `err.message` for dispatch actions | None | OrderListView routes via `useDispatchActions`; only `OrderDetailView.tsx:260` (fetch error, unrelated) |
| Generic `cancelOrder` | Untouched | orderService.ts:822; only `useOrderActions.ts:273` calls it |
| `startPreparation` callers | All updated | 3 callers use the 1-arg signature; no `profile.id` guard remains |
| Realtime tenant guard | OK | `cancelled.tenant_id !== tenantId` return (DispatcherDashboard.tsx ~L170); strict (missing tenant_id is ignored, documented risk); REPLICA IDENTITY FULL verified |
| S2 / S4 / S5 | OK | getDispatchOrder `.in('status', [...4])`; `parseDispatchParams` swap; `useDispatchSelectedOrder` keeps last order while `!boardReady` |

### Coherence (Design)
| Decision | Followed? | Notes |
|----------|-----------|-------|
| Gates by `has_permission` (edit/delete/approve) | Yes | |
| Single-order RETURNS text; assign jsonb | Yes | |
| Unassign only Approved (WA001 otherwise) | Yes | SQL + panel option hidden |
| WA006 reuse, validated once | Yes | |
| COALESCE handled_by; server clock | Yes | |
| No `web_order_op`, no stock in RPC | Yes | catalog-asserted |
| `toDispatchError` own mapper | Yes | |
| Panel not optimistic, select disabled while RPC | Yes | |
| `startPreparation(orderId)` drops userId | Yes | |
| onStale awaited | Yes | |
| File Changes table | Yes | plus extras: `SelectField.tsx` (additive `disabled` option), `AllOrdersTable/PendingOrdersTable/OrderCard/ordersTableParts/orderListFixtures` (prop plumbing). All additive |
| Deviation: `onAssigned` option, `invalidInput` kind, `generic` key, M6 (NULL id -> 22023 instead of design silence) | Valid improvements | documented in apply-progress |

---

### Issues Found

**CRITICAL** (must fix before archive): None.

**WARNING** (should fix / act on):
1. SQL has never been executed (migration + rollback). First run is the deploy transaction; any assertion/plpgsql error aborts and rolls back the whole file and blocks the push. Mitigated by blind review (SHIP) + M1-M9 verified present above.
2. Behavior block is skipped (NOTICE only) if the migration role lacks INSERT on `auth.users` (migration L646-649, L969-972): the deploy would pass with NO runtime verification. Check the deploy log for `OMITIDO`.
3. Pre-deploy permission matrix (4.3) is BLOCKING: the gates are `despacho.edit/delete` and `pedidos.approve`; a tenant whose matrix differs from the seed would see 42501 for roles that could dispatch before (previously gated by RLS/`despacho.view`/role names). Run the query below before pushing.
4. Spec drift C1-C4 must be applied to the delta specs before archive (proposed text above), otherwise the main specs will contradict the shipped behavior.
5. Accepted risk: direct PostgREST UPDATE on `orders` still bypasses the RPCs (header L49-51 and design). Not closed by this change; do not claim otherwise.
6. True concurrency (Concurrent start / Double confirm) is proven only by design + sequential second call (header L44-47).

**SUGGESTION**:
1. `OrderListView.tsx:70` / `OrderDetailView.tsx:102-109`: generic cancel on Approved/In Preparation orders still uses role names and a direct UPDATE (`useOrderActions.ts:273`), so it bypasses `despacho.delete` and the new server gate. Out of scope by design; candidate for the column-guard follow-up.
2. `OrderDetailView` with a `propOrder` does not re-read the order on stale (`fetchOrderData` only reloads items): pre-existing; consider reloading the header in a follow-up.
3. `DispatchPanel.tsx` select: an In Preparation order with `handled_by = null` (should not exist) renders value `''` with no matching option. Cosmetic edge.
4. Verify block L754-760, L892, L903, L947-950 read `audit_log` columns outside any handler; columns exist today, but a future schema drift would hard-fail the deploy despite "informational" intent. Wrap in a sub-block with `EXCEPTION WHEN OTHERS -> NOTICE` if desired.
5. 12 pre-existing eslint problems (`no-explicit-any`, exhaustive-deps) in touched files remain.

---

### (a) PRE-DEPLOY checklist (task 4.3, user, read-only, BLOCKING before push)

Run in the Supabase SQL editor:
```sql
SELECT t.name AS tenant, pm.role_name, pm.resource, pm.can_view, pm.can_edit, pm.can_delete, pm.can_approve
FROM public.permission_matrix pm JOIN public.tenants t ON t.id = pm.tenant_id
WHERE pm.resource IN ('despacho','pedidos')
ORDER BY t.name, pm.resource, pm.role_name;
```
Required values, per tenant (the tenant that actually operates):
- [ ] `despacho` / `despachador`: `can_view = true`, `can_edit = true`, `can_delete = false` (despachador must start/confirm but not cancel); `pedidos` / `despachador`: `can_approve = false` is the expected seed (a despachador cannot reassign dispatchers).
- [ ] `despacho` / `admin` and `supervisor`: `can_view`, `can_edit`, `can_delete` all `true`.
- [ ] `pedidos` / `admin` and `supervisor`: `can_approve = true` (needed for assigning the dispatcher).
- [ ] `despacho` / `vendedor`: `can_edit = false` and `can_delete = false`.
- [ ] Every tenant that uses Despacho has rows for these roles (a missing row = permission denied = 42501).
If anything differs: STOP; choose between a data fix (UPDATE permission_matrix) or changing the gate in the migration. Do not push.

### (b) Manual QA checklist (4.4, en español)

- [ ] Admin: en Despacho, "Empezar a preparar" en un pedido Aprobado sin despachador: pasa a En preparación y queda como despachador quien lo inició.
- [ ] Admin: pedido Aprobado con despachador X asignado, empezar a preparar con otro usuario: el despachador sigue siendo X.
- [ ] "Confirmar entrega" desde En preparación: pasa a Entregados; con el modal descartado no cambia nada.
- [ ] "Cancelar pedido" (admin): el pedido pasa a Cancelado y el stock del producto sube UNA sola vez (comparar inventario antes/después; repetir sobre el ya cancelado no debe sumar más).
- [ ] Rol despachador: puede empezar y confirmar, NO ve "Cancelar pedido", y el bloque Despachador del panel es solo texto (sin select).
- [ ] Admin/supervisor: en el panel, el select de Despachador permite asignar, reasignar (también En preparación) y "Sin despachador" solo en Aprobado; aparece el aviso de éxito y el tablero/panel se refrescan; el select se deshabilita mientras corre.
- [ ] Despachador inactivo asignado: aparece deshabilitado en el select.
- [ ] Pedidos Entregado/Cancelado: el despachador es solo texto aunque seas admin.
- [ ] Stale: abrir el mismo pedido en dos pestañas, empezar en una y luego en la otra: toast neutro "Este pedido cambió mientras lo veías. Actualizamos los datos." sin texto crudo, y el tablero se refresca (probar en Despacho, Lista de pedidos y Detalle).
- [ ] Lista de pedidos: "Enviar a preparación" en un Aprobado funciona; con un usuario sin `despacho.edit` la opción no aparece; un 42501 muestra mensaje de permiso, nunca el error crudo.
- [ ] URL `/despacho?desde=2026-12-20&hasta=2026-12-10`: el rango se intercambia (10 a 20) y se aplica.
- [ ] URL `/despacho?pedido=<id de un Draft>` y de un Pending: no abre panel, toast informativo y se limpia `pedido` de la URL. Con un Cancelado: abre en solo lectura.
- [ ] Realtime: cancelar un pedido desde otra sesión del mismo tenant muestra el toast (confirma que el payload trae `tenant_id`); un evento de otro tenant no debe mostrar nada.
- [ ] Detalle del pedido (Pedidos/Detalle): cancelar sigue funcionando como antes (cancelOrder genérico intacto).

### (c) Post-deploy read-only SQL checks (4.5)

```sql
-- 1. Existencia, SECURITY DEFINER y search_path (esperado: 4 filas, prosecdef = true, proconfig = {"search_path=public, pg_temp"})
SELECT p.proname, p.prosecdef, p.proconfig, pg_get_function_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS ret
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('start_order_preparation','confirm_order_delivery','cancel_dispatch_order','assign_order_dispatcher')
ORDER BY p.proname;

-- 2. Privilegios (esperado: authenticated = true, anon = false, service_role = false en las 4)
SELECT f.sig,
       has_function_privilege('authenticated', f.sig, 'EXECUTE') AS authenticated,
       has_function_privilege('anon', f.sig, 'EXECUTE')          AS anon,
       has_function_privilege('service_role', f.sig, 'EXECUTE')  AS service_role
FROM (VALUES ('public.start_order_preparation(uuid)'),
             ('public.confirm_order_delivery(uuid)'),
             ('public.cancel_dispatch_order(uuid)'),
             ('public.assign_order_dispatcher(uuid[],uuid)')) AS f(sig);

-- 3. Migracion registrada (esperado: 1 fila)
SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261225090000';

-- 4. Triggers de entorno intactos (esperado: on_order_cancelled y aa_guard_pedido_web_orders, tgenabled = 'O')
SELECT tgname, tgenabled FROM pg_trigger
WHERE tgrelid = 'public.orders'::regclass AND tgname IN ('on_order_cancelled','aa_guard_pedido_web_orders') AND NOT tgisinternal;
```

Deploy log (CI job de `supabase db push` o Dashboard > Logs > Postgres filtrando `R3B VERIFY`):
- `R3B VERIFY FAIL ...` => el deploy aborta y hace rollback completo (no queda nada aplicado); el texto dice que aserción falló.
- `R3B VERIFY: bloque de comportamiento OMITIDO ... Motivo: ...` => el catálogo SÍ se verificó, pero la suite de comportamiento NO corrió (sin INSERT en auth.users). Inesperado en producción: tratarlo como verificación incompleta y apoyarse en QA manual (4.4) o correr el bloque a mano en una transacción con ROLLBACK.
- `R3B VERIFY AVISO: auditoria ...` => solo informativo (tr_audit_orders/fn_capture_audit); no bloquea, pero revisar la auditoría de `orders`.
- `R3B VERIFY: el trigger de alta de items no dejo Pera en 7` / `tr_audit_orders / audit_log no estan activos` => informativos.
- Un deploy limpio sin `OMITIDO` es la señal de que la suite de comportamiento corrió.

---

### Verdict
**PASS WITH WARNINGS**

TS side runtime-verified: 2508/2509 tests (only accepted Manzana fails), tsc exit 0, eslint = only the 12 pre-existing problems. SQL statically verified in depth (all M1-M9 fixes present and correct, contract with the front consistent) but unexecuted until deploy. Pending for the user: 4.3 (blocking), 4.4, 4.5; spec drift C1-C4 to apply before archive.
