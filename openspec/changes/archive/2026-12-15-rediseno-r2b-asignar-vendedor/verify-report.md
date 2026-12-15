## Verification Report

**Change**: rediseno-r2b-asignar-vendedor
**Version**: delta specs (order-seller-assignment, admin-orders-list, web-order-approval)
**Mode**: Strict TDD (SQL adapted: self-verifying DO blocks, never executed locally)

---

### Completeness
| Metric | Value |
|--------|-------|
| Tasks total | 28 |
| Tasks complete | 24 (Batches 1-4) |
| Tasks incomplete | 4 |

Incomplete: 5.1 and 5.2 are executed by this verification (see below, both OK: they are checked off by this report). 5.3 Manual QA and 5.4 Post-deploy SQL are PENDING for the user.

---

### Build & Tests Execution

**Typecheck** (`npx tsc --noEmit -p tsconfig.app.json`): PASSED, exit 0, no output.

**Tests** (`npx vitest run`): 2181 passed / 1 failed / 0 skipped (173 files, 172 passed).
```
FAIL src/utils/excelUtils.test.ts > mapExcelRowToProduct > should map a raw row to a clean product object  (known accepted failure 'Manzana', unrelated)
```
**Coverage**: not run (not available / no threshold configured for this change).
**eslint**: not re-run here; apply-progress reports only pre-existing `no-explicit-any` (orderService.ts:663/666, OrderListView.web.test.tsx).

---

### TDD Compliance
| Check | Result |
|-------|--------|
| TDD evidence table in apply-progress | Yes, batches 1, 2-3, 4 |
| RED recorded before GREEN | Yes for 2.1, 2.2, 3.x, 4.x (import/fn missing failures). 2.3 was written with impl in the same step (acknowledged, WARNING-level) |
| SQL "tests" | DO blocks written first with `(pendiente)`; GREEN never executed (no local Postgres) |
| Triangulation | Present (status matrix, roles, partial, error paths) |

### Test Layer Distribution
| Layer | Where |
|-------|-------|
| SQL catalog + behavior | migration DO blocks (deploy-time) |
| Unit | assignSeller.test.ts, ordersTableHelpers.test.ts, orderRowActions.test.ts, orderService.web.test.ts, useSellerOptions.test.tsx, useAssignSeller.test.tsx |
| Integration (RTL) | AssignSellerModal.test.tsx, OrderFailureList.test.tsx, OrderListView.web.test.tsx, OrderListView.porAprobar.test.tsx, PendingOrdersTable/AllOrdersTable tests, ordersListI18n.test.ts |

---

### SQL static verification (migration 20261224090000 + rollback)

| Item | Evidence | Result |
|------|----------|--------|
| M1: fixtures fatal except auth.users | Only `EXCEPTION WHEN insufficient_privilege` at L542 around the `auth.users` insert; tenants/user_profiles/permission_matrix/customers/products/orders/order_items inserts (L532-599) are unguarded. Remaining `EXCEPTION WHEN OTHERS` are in helpers (zz_try/zz_q/zz_json), the service_role probe (L519-526, only disables strict service_role cases with NOTICE) and sentinel | OK |
| M1: skip reports reason | `v_err := SQLERRM` + final `RAISE NOTICE '... OMITIDO ... Motivo: %'` (L815-818) | OK |
| M2: approver fixture fatal | `zzr2b_aprobador` insert unguarded (L603-605), `v_apr := true` always when ready, H8/H9/V1 always run | OK |
| m3: rollback lock_timeout + note | confirmed in rollback per apply-progress (SET LOCAL lock_timeout; schema_migrations note) | OK (not re-read line by line) |
| m4: RPC header documents raw SQLSTATE | L20-22 | OK |
| approve_web_order diff vs 20261215090000 | real `diff` of function body: only line 69 `seller_id = v_uid` -> `seller_id = COALESCE(seller_id, v_uid)` (the extra diff lines are only my range overshooting into REVOKE/GRANT, which are present verbatim after the function, L244-245) | OK |
| Policy | `AND (seller_id IS NULL OR public.has_permission('pedidos','approve'))`, all other predicates unchanged (L252-260) | OK |
| Grants | REVOKE ALL FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE TO authenticated (L158-159, L244-245) | OK |
| Invariants | `assert_internal_user()` + `has_permission('pedidos','approve')` -> 42501; 22023 for NULL/0/>100/NULL element; WA006 role `&& admin/supervisor/vendedor`, `coalesce(is_active,true)`, same tenant; WA004/WA001 per order; WA001 for status not in Pending/Approved/In Preparation; single UPDATE of seller_id; flag set before and cleared after; guard trigger presence asserted | OK |

---

### Spec Compliance Matrix

Legend: SQL-C = catalog DO assertion, SQL-B = behavior DO assertion (both executed only at deploy, so reported as COMPLIANT-STATIC, not runtime-proven); UT = vitest/RTL (passed in this run).

| Requirement | Scenario | Evidence | Result |
|-------------|----------|----------|--------|
| Permission/tenant | Approver assigns | SQL-B H1/H2/H8; UT orderService.web.test (assignSeller mapping) | COMPLIANT (UT) + static SQL |
| Permission/tenant | No permission | SQL-B P1-P6 (anon, store customer, vendedor, despachador, inactive); UT service error map 42501 | COMPLIANT (UT) + static SQL |
| Permission/tenant | Foreign or unknown order | SQL-B T1-T5; UT service WA004 | COMPLIANT (UT) + static SQL |
| Assignable statuses | Allowed status | SQL-B H1-H3 (stock 10 unchanged); UT assignSeller/isAssignableOrder tables | COMPLIANT |
| Assignable statuses | Forbidden status | SQL-B F1-F4, L2; UT modal WA001 -> `orders.list.assign.invalidStatus` | COMPLIANT |
| Valid seller | Invalid seller | SQL-B S1-S7; UT isAssignableSeller; service WA006->invalid_seller | COMPLIANT |
| Valid seller | Picker filter | UT useSellerOptions.test (assignableSellers vs sellers), AssignSellerModal.test (options) | COMPLIANT |
| WA005 guard intact | Attacks still fail | SQL-B k1-k5 x {authenticated, service_role} x {with/without flag}, W1-W4; SQL-C guard triggers enabled | COMPLIANT-STATIC (deploy-time) |
| WA005 guard intact | Partial batch | SQL-B L1-L4; UT summarizeAssignResult, modal partial | COMPLIANT |
| Assign UI | Row assign | UT OrderListView.web.test (row assign, refresh list/counts/badges) | COMPLIANT |
| Assign UI | Bulk results | UT AssignSellerModal.test bulk partial, OrderFailureList.test, OrderListView.web.test | COMPLIANT |
| Row actions menu | Pending menu order | UT orderRowActions.test | COMPLIANT |
| Row actions menu | Legacy Pending | UT orderRowActions.test (Aprobar disabled, Asignar enabled) | COMPLIANT |
| Row actions menu | Multi-role cancel | UT orderRowActions.test (pre-existing R2) | COMPLIANT |
| Row actions menu | No approve permission | UT orderRowActions.test | COMPLIANT |
| Row actions menu | Status gating | UT orderRowActions.test (Draft/Delivered/Cancelled) | COMPLIANT |
| Bulk assign seller | Bar action | UT OrderListView.web.test | COMPLIANT |
| Bulk assign seller | Partial result | UT OrderListView.web.test + modal test | COMPLIANT |
| Bulk assign seller | Hidden without permission | UT OrderListView.web.test, Pending/AllOrdersTable tests | COMPLIANT |
| Visibilidad Pending web | Vendedor own ve Pending web | SQL-B V2, V4 | COMPLIANT-STATIC |
| Visibilidad Pending web | Aprobador ve asignados | SQL-B V1 (own-scope approver via synthetic role) + SQL-C policy regex | COMPLIANT-STATIC |
| Visibilidad Pending web | Otro vendedor no ve asignado ajeno | SQL-B V3 (skipped with NOTICE if env control v_iso fails) | PARTIAL (conditional) |
| Visibilidad Pending web | Vendedor own no ve ajenos | pre-existing policy; env control `v_iso` | COMPLIANT-STATIC |
| Visibilidad Pending web | Cross-tenant | SQL-B V5, T1 | COMPLIANT-STATIC |
| Aprobacion | Exitosa sin asignar | SQL-B A3/A4 | COMPLIANT-STATIC |
| Aprobacion | Conserva vendedor | SQL-B A1/A2 (stock 10->8 once) + SQL-C COALESCE | COMPLIANT-STATIC |
| Aprobacion | Stock insuficiente | not re-tested in this migration (WA002 text asserted in SQL-C; behavior covered by 20261215090000) | PARTIAL |
| Aprobacion | Concurrentes | catalog FOR UPDATE ordering only (no concurrent test possible in DO) | PARTIAL |
| Aprobacion | Doble aprobacion | SQL-B A5/A6 | COMPLIANT-STATIC |
| Aprobacion | Sin permiso | SQL-C (42501 + has_permission in both RPCs); P1-P5 for assign | COMPLIANT-STATIC |

**Compliance summary**: all UI/service scenarios runtime-proven by passing vitest. SQL scenarios are statically mapped to DO assertions and will first execute at deploy (single transaction, any failure rolls back). 3 PARTIAL (V3 conditional, stock insufficient and concurrent approval not re-exercised).

---

### Correctness (Static)
| Requirement | Status | Notes |
|------------|--------|-------|
| assign_order_seller RPC | Implemented | single write path, DEFINER, search_path, grants |
| Assignable statuses | Implemented | SQL + `ASSIGNABLE_STATUSES` in ordersTableHelpers |
| Valid seller | Implemented | server WA006 + `isAssignableSeller` in picker |
| WA005 guard unchanged | Implemented | no guard migration touched; attacks asserted |
| approve COALESCE | Implemented | diff: one line |
| Policy widened | Implemented | only OR has_permission |
| Row menu, bulk bar, selection | Implemented | `isSelectableOrder = canApprove && isAssignableOrder`; bulk Approve gets `selectedOrders.filter(isWebPending)`, disabled at 0 |
| Modal | Implemented | `createPortal`, `max-w-[28rem]` |
| Refresh | Implemented | `onFinished` -> `refreshAll` (list, counts, navBadges) + clear selection |
| i18n | Implemented | es/en `orders.list.assign.*`, `invalidStatus`, `invalid_seller`; 0 `[EN]` strings in `orders` namespace (2171 pre-existing in other namespaces, untouched); parity test green |
| Post-apply WA001 wording | Implemented | AssignSellerModal maps WA001 -> `orders.list.assign.invalidStatus` (es+en), covered by modal test |

### Coherence (Design)
| Decision | Followed? | Notes |
|----------|-----------|-------|
| One RPC with uuid[] and sub-block per order | Yes | |
| Lock ORDER BY id FOR UPDATE | Yes | catalog-asserted |
| Seller validated once (WA006) | Yes | |
| 22023 for bad array | Yes | also covers NULL element (documented deviation) |
| Same seller => ok, no UPDATE | Yes | H6 |
| Approve minimal diff | Yes | |
| useSellerOptions returns {sellers, assignableSellers} | Yes | |
| Result element `order_number` | Yes | spec only demands {id, ok, code} |
| updated_at untouched | Deviation (valid) | column does not exist |

---

### Issues Found

**CRITICAL**: None.

**WARNING**:
1. SQL behavior has never been executed; the first run is the deploy transaction (risk: plpgsql/assertion error blocks the deploy, rolls back safely). Mitigated by the independent blind review and static diffs.
2. V3 (other own-scope vendedor does not see assigned web Pending) is conditional on the env control `v_iso`; scenario "Otro vendedor no ve asignado ajeno" may be skipped with a NOTICE.
3. Spec scenarios "Stock insuficiente" and "Aprobaciones concurrentes" are not re-exercised by this migration (only catalog: FOR UPDATE, WA002); covered by the previous R2 migration.
4. Behavior block is skipped (NOTICE only) if the migration role lacks write privilege on auth.users (42501): deploy would pass without runtime verification. Check the log (see below).
5. `lock_timeout 3s` for the whole migration: DROP/CREATE POLICY on orders may time out under load; retry.

**SUGGESTION**:
1. Task 2.3 was not run RED in isolation (written with impl); fine but note.
2. Add a unit test of the rollback only if a local Postgres ever becomes available.
3. Pre-existing finding (out of scope): 20261223090000 fixture may violate `orders_seller_required_chk`; check its deploy log.
4. Pre-existing eslint `no-explicit-any` in touched test/service files.

---

### Pending (user)
- 5.3 Manual QA: row/bulk assign per tab, partial failure, approve keeps seller, approver sees assigned, other vendedor does not. PENDING.
- 5.4 Post-deploy SQL checks (section below). PENDING.

### Post-deploy SQL checks

Run read-only in the Supabase SQL editor after deploy.

```sql
-- 1. Function exists, SECURITY DEFINER, fixed search_path (expect 1 row: prosecdef = true, proconfig contains search_path=public, pg_temp)
SELECT p.proname, p.prosecdef, p.proconfig, pg_get_function_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS ret
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('assign_order_seller', 'approve_web_order');

-- 2. Grants (expect authenticated = true, anon = false, service_role = false for both)
SELECT f.sig,
       has_function_privilege('authenticated', f.sig, 'EXECUTE') AS authenticated,
       has_function_privilege('anon', f.sig, 'EXECUTE')          AS anon,
       has_function_privilege('service_role', f.sig, 'EXECUTE')  AS service_role
FROM (VALUES ('public.assign_order_seller(uuid[],uuid)'), ('public.approve_web_order(uuid)')) AS f(sig);

-- 3. approve_web_order keeps the assigned seller (expect true)
SELECT position('COALESCE(seller_id' IN pg_get_functiondef('public.approve_web_order(uuid)'::regprocedure)) > 0 AS has_coalesce;

-- 4. Policy widened (expect true)
SELECT policyname, cmd, qual,
       qual ILIKE '%has_permission%approve%' AS has_approve_permission
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'orders' AND policyname = 'orders_select_web_pending';

-- 5. WA005 guard triggers still enabled (expect 2 rows, tgenabled = 'O')
SELECT tgname, tgenabled FROM pg_trigger
WHERE tgname IN ('aa_guard_pedido_web_orders', 'aa_guard_pedido_web_items') AND NOT tgisinternal;

-- 6. Migration registered
SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261224090000';
```

Migration log ('R2B VERIFY' NOTICE lines): the migration emits NOTICEs only when something is skipped (no auth.users privilege, no service_role, env control failed); on a full pass it prints nothing, and any failure aborts the deploy with `R2B VERIFY FAIL`. Where to look: the CI/GitHub Actions deploy job output (supabase db push) shows NOTICE lines, or Supabase Dashboard > Logs > Postgres Logs filtered by `R2B VERIFY` (needs dashboard log access). If you have no log access, the checks above prove the catalog state; to prove the behavior ran, a clean successful deploy with no `OMITIDO` line is the signal. Without log access, treat the absence of a deploy failure plus manual QA 5.3 as the behavioral evidence, or run the DO block manually in the SQL editor inside a transaction you ROLLBACK (it self-cleans via the ZZ001 sentinel; the editor shows NOTICEs in the Results/Messages tab).

---

### Verdict
**PASS WITH WARNINGS**

All UI/service behavior is runtime-verified (2181/2182 tests, only the known Manzana failure; tsc clean). SQL is statically verified (invariants, review fixes M1/M2/m3/m4, one-line diffs) but unexecuted until deploy; manual QA 5.3 and post-deploy checks 5.4 remain pending for the user.
