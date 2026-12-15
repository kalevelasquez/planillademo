# Apply Progress: rediseno-r2b-asignar-vendedor

**Mode**: Strict TDD (adapted for SQL: no local Postgres runner. The "tests" are the self-verifying DO blocks in the migration, written first, then the implementation, then a static review and diff.)

## Batch 1 — Migration + rollback (SQL): COMPLETE (9/9)

- [x] 1.1 Header, `SET LOCAL lock_timeout = '3s'`, DO block skeleton (ZZ001 sentinel; fixtures in a try block, so a fixture failure gives NOTICE and the block is skipped)
- [x] 1.2 `assign_order_seller(uuid[], uuid) RETURNS jsonb`: DEFINER, `search_path = public, pg_temp`, REVOKE ALL FROM PUBLIC/anon/authenticated/service_role + GRANT EXECUTE TO authenticated; 42501 / 22023 (NULL, empty, >100, NULL element) / WA006 (once per call); ids deduplicated and sorted; `PERFORM … ORDER BY o.id FOR UPDATE` scoped to the tenant
- [x] 1.3 Per-order `BEGIN … EXCEPTION WHEN OTHERS` sub-block: WA004 / WA001 / same seller = ok with no UPDATE; flag `teknergy.web_order_op` = id → `UPDATE … SET seller_id` → flag `''` (also cleared after the sub-block)
- [x] 1.4 `approve_web_order` copied verbatim from 20261215090000 except `seller_id = COALESCE(seller_id, v_uid)`
- [x] 1.5 Policy `orders_select_web_pending`: `AND (seller_id IS NULL OR public.has_permission('pedidos', 'approve'))`; every other predicate verbatim
- [x] 1.6 Catalog DO block (`R2B VERIFY FAIL`)
- [x] 1.7 Behavior DO block (P1–P6, B1–B4, S1–S7, H1–H9, L1–L4, F1–F4, T1–T5, V1–V5, k1–k5 attacks ×{authenticated, service_role}×{with/without flag}, W1–W4, A1–A9)
- [x] 1.8 Rollback `.down.sql`: DROP RPC; approve + policy literal from 20261215090000; `$down_verify$` block
- [x] 1.9 Static review + real diff (below)

## Files

| File | Action |
|---|---|
| `supabase/migrations/20261224090000_asignar_vendedor_pedidos.sql` | Created (sorts last, after `20261223090000`) |
| `supabase/rollback/20261224090000_asignar_vendedor_pedidos.down.sql` | Created |

## TDD Cycle Evidence

| Task | RED (assertion written first) | GREEN (implementation) | REFACTOR / review |
|---|---|---|---|
| 1.1 | Sentinel + fixture-skip skeleton written before any implementation | n/a (scaffold) | Same pattern as 20261215090000/100000 |
| 1.2–1.3 | Catalog A (DEFINER, grants, ORDER BY o.id FOR UPDATE, single UPDATE that changes only seller_id, codes, EXCEPTION sub-block, role check) + behavior P/B/S/H/L/F/T, with `-- (pendiente)` in place of the implementation, so it would fail: function missing | `assign_order_seller` added | Replaced `array_position(…, NULL)` with `EXISTS (unnest … IS NULL)` to cover multidimensional arrays |
| 1.4 | Catalog `COALESCE(seller_id, v_uid)` + behavior A1–A7 (fail on the old body: seller = approver) | approve copy with a 1-line change | `diff`: only line 69 differs |
| 1.5 | Catalog regex on `pg_policies.qual` + V1/V3 (fail on the old policy) | Policy recreated | Regex accepts schema-qualified or unqualified deparsing (`(public\.)?`) |
| 1.8 | `$down_verify$` asserts the pre-R2b state | Rollback written | `diff` against 20261215090000: identical (exit 0) |

No local Postgres, so GREEN was never executed. The first real run is the deploy to main, inside a single transaction.

## Static diff (task 1.9)

```
=== approve: 20261215090000 (L113-194) vs 20261224090000 (L160-241)
69c69
<      SET status = 'Approved', seller_id = v_uid
---
>      SET status = 'Approved', seller_id = COALESCE(seller_id, v_uid)
=== approve: 20261215090000 vs rollback (L22-103)       -> identical (exit 0)
=== policy: 20261215090000 (L326-335) vs 20261224090000 (L247-256)
8c8
<     AND seller_id IS NULL
---
>     AND (seller_id IS NULL OR public.has_permission('pedidos', 'approve'))
=== policy: 20261215090000 vs rollback (L106-115)       -> identical (exit 0)
```
Dollar-quote tags are balanced ($$ ×4, $zz$ ×14 = 7 helpers, $q$ ×10 = 5 attacks, $verify_catalog$/$verify_behavior$ ×2). One BEGIN/COMMIT per file. The approve REVOKE/GRANT lines are verbatim.

## Deviations
- Result element is `{id, ok, code, order_number}` (design.md), not `order_id`. The spec only requires `{id, ok, code}`.
- `updated_at` is not touched: `orders` has no such column in the migration history.
- Active seller = `coalesce(is_active, true)`, consistent with `assert_internal_user`.
- 22023 also covers a NULL element inside the array (no explicit spec rule for it).

## Risks / not statically verifiable
- Behavior has never been executed. Any assertion or plpgsql error only shows up on deploy (the whole migration rolls back, so it is safe but blocks the deploy).
- `lock_timeout 3s` covers the whole migration: under load, DROP/CREATE POLICY on `orders` can time out. Retry.
- V3 (another own-scope seller does not see an assigned order) is only asserted if the environment control passes (an own-scope seller does not see another seller's order). Otherwise it is skipped with a NOTICE.
- The own-scope approver uses a synthetic JWT role `zzr2b_aprobador` (with a permission_matrix row). If that insert fails, H8/H9/V1 are skipped with a NOTICE.
- Finding (out of scope): the 20261223090000 fixture inserts an `interno` Approved order with `seller_id NULL`, which would violate `orders_seller_required_chk`. Its behavior block may have been silently skipped (NOTICE) in prod. Check the S4 deploy log.

## Batches 2 and 3 — Service, pure modules, row actions, selection: COMPLETE (6/6)

Mode: Strict TDD (vitest). Typecheck clean; full suite: only the known `excelUtils` 'Manzana' failure.

- [x] 2.1 `orderService.assignSeller(ids, sellerId)`: RPC `assign_order_seller` `{p_order_ids, p_seller_id}`; rows `{id, ok, code, order_number}` mapped to `AssignResultItem {id, ok, code, orderNumber}`; `WA006` -> `invalid_seller` (`orders.web.errors.invalid_seller`), 42501/WA004/WA001 via existing map, 22023 -> generic.
- [x] 2.2 `list/assignSeller.ts`: `isAssignableSeller` (active + role admin/supervisor/vendedor), `summarizeAssignResult` -> `{total, succeeded, failed, allOk}`.
- [x] 2.3 `useSellerOptions` returns `{ sellers, assignableSellers }` from one fetch (existing consumer destructures `sellers`; unchanged).
- [x] 3.1 `ordersTableHelpers`: `isAssignableOrder` (Pending any origin, Approved, In Preparation); `isSelectableOrder = canApprove && isAssignableOrder`.
- [x] 3.2 `orderRowActions`: `assignSeller` (icon `user`, tone default) after the next-step action, only canApprove; legacy Pending keeps Aprobar disabled + Asignar enabled. `RowActionIcon` gained `'user'` and `ordersTableParts` maps it to lucide `User`.
- [x] 3.3 R2 tests updated (OrderListView.web, PendingOrdersTable, AllOrdersTable, orderRowActions). `OrderListView.tsx`: bulk Approve receives `selectedOrders.filter(isWebPending)` and is `disabled` at 0. Two new RTL tests (mixed selection approves only web Pending; Approved-only selection disables Aprobar seleccionados).

### TDD Cycle Evidence (batches 2-3)
| Task | Test file | Safety net | RED | GREEN | TRIANGULATE | REFACTOR |
|---|---|---|---|---|---|---|
| 2.1 | `src/services/orderService.web.test.ts` | 16/16 | 7 failed (assignSeller not a function) | 23/23 | mapping + null data + 5 error codes | none needed |
| 2.2 | `list/assignSeller.test.ts` | N/A (new) | import failed | 12/12 | roles x4 valid, 3 invalid, inactive, malformed; ok/partial/all-fail | none needed |
| 2.3 | `list/useSellerOptions.test.tsx` | 2/2 | written with impl in the same step (not run red in isolation) | 3/3 | active vs assignable divergence + error path | extracted `toOption` |
| 3.1 | `list/ordersTableHelpers.test.ts` | N/A (new) | 9+ failed (export missing) | pass | 6 assignable + 3 not; selectable matrix | none needed |
| 3.2 | `list/orderRowActions.test.ts` | 9/9 | 19 failed across 3.1+3.2 | pass | per status, canApprove off, legacy | none needed |
| 3.3 | `OrderListView.web.test.tsx` (+Pending/AllOrdersTable) | 306 orders tests | 2 new failed | 308/308 | mixed vs approved-only | none needed |

### Deviations / notes
- i18n pulled forward from 4.5: added `orders.list.actions.assignSeller` and `orders.web.errors.invalid_seller` (es+en) because `ordersListI18n.test.ts` fails if a row action label is missing. The rest of 4.5 (`orders.list.assign.*`) is still pending.
- Selecting a row for assign now also shows the checkbox on legacy Pending, Approved and In Preparation rows; header "select all" follows `isSelectableOrder`.
- `OrderListView.tsx` has no handler for the `assignSeller` row action yet (Batch 4.4): the menu item is rendered but does nothing until wired.
- Pre-existing eslint `no-explicit-any` at orderService.ts:663/666 (not touched).

## Review fixes (batch 1, round 2)

- **M1 (vacuous pass)**: the `tenants` UPDATE/INSERT, `user_profiles`, `permission_matrix`, `customers`, `products`, `orders` and `order_items` inserts are no longer caught. Any failure aborts the deploy. Only the `auth.users` insert is guarded, and only for `insufficient_privilege` (42501): it records `v_err` and skips. After the sentinel, `IF NOT v_ready THEN RAISE NOTICE '… OMITIDO … Motivo: %', v_err`. This works because plpgsql variables survive the sub-block rollback.
- **M2**: the `zzr2b_aprobador` insert into `permission_matrix` is no longer caught. `v_apr` is always true when fixtures exist, so V1/H8/H9 always run.
- **m3**: the rollback now has `SET LOCAL lock_timeout = '3s'`, plus a header note: applying it by hand leaves the 20261224090000 row in `supabase_migrations.schema_migrations`. Prefer copying it as a forward migration.
- **m4**: the RPC header documents that a per-order `code` can be a raw SQLSTATE outside the documented set (e.g. 40P01, 55P03, WA005, 23xxx); the frontend maps unknown codes to generic.
- m2 (has_permission initplan): skipped, as the coordinator instructed.

Static checks re-run: approve diff is still only line 69; policy diff is still only line 8; the rollback's approve and policy are identical (exit 0). Dollar-quote tags are balanced ($$ 4, $zz$ 14, $q$ 10, verify ×2 each; rollback $$ 2, $down_verify$ 2). One BEGIN/COMMIT per file. One `IF v_ready` ↔ one `END IF` in the behavior block.

Fixture re-trace (failures are now fatal):
- `orders_seller_required_chk`: the web orders (W1, W2, B) are Pending with NULL seller, which the check allows. Every interno order has seller uAdm. OK.
- Draft unique index `(seller_id, customer_id) WHERE Draft`: there is only one Draft (uAdm, cA). OK.
- `UNIQUE(tenant_id, order_number)`: numbers are stamped and unique. `channel` defaults to 'tienda'.
- `customers.price_list` (dropped in 20260302222026) and `products.sku` (dropped in 20260226172402) no longer exist. The customers/products column lists are identical to the unguarded fixtures 20261215090000 already ran in prod.
- `user_profiles` roles are all valid. `permission_matrix` uses fresh tenants, so the unique key cannot conflict.

## Batch 4 — Hook, modal, wiring, i18n: COMPLETE (5/5)

Mode: Strict TDD (vitest). Full suite: only the known `excelUtils` 'Manzana' failure (2180 passed). `tsc` clean. eslint on touched files: only the pre-existing `no-explicit-any` in `OrderListView.web.test.tsx` (`profile ... as any`, not mine).

- [x] 4.1 `list/useAssignSeller.ts`: `run(ids, sellerId)` -> `{ isRunning, summary, error, reset }`; one RPC call, ignores re-entry, whole-call error -> `WebOrderError` (non-WebOrderError -> generic), `onFinished` only when the call completed.
- [x] 4.2 `list/OrderFailureList.tsx` (generic `orderNumber — reason` list); `BulkApproveResultModal` now uses it (its 4 tests untouched and green).
- [x] 4.3 `list/AssignSellerModal.tsx`: portal to `document.body`, `max-w-[28rem]`, select of `assignableSellers`, single + bulk, confirm/cancel disabled while running, inline per-order failures (reason via `toWebOrderError({code}).i18nKey`), alert for whole-call errors with retry, summary + Cerrar after the call. Closed when `orders` is empty (state lives in an inner dialog component, so it resets on reopen).
- [x] 4.4 `OrderListView.tsx`: `assignSeller` row action -> `setAssignTarget([order])`; BulkActionBar gets `assignSeller` (secondary) for the whole `selectedOrders`; `AssignSellerModal` `onFinished` clears selection + `refreshAll` (list + counts + navBadges). `assignTarget` is independent of the selection so the modal keeps its results after the selection is cleared.
- [x] 4.5 i18n es+en `orders.list.assign.*` (title, target_one/other, seller, placeholder, noSellers, confirm, assigning, cancel, close, summary). `actions.assignSeller` and `web.errors.invalid_seller` were added in batches 2-3.

### TDD Cycle Evidence (batch 4)
| Task | Test file | Safety net | RED | GREEN | TRIANGULATE | REFACTOR |
|---|---|---|---|---|---|---|
| 4.1 | `list/useAssignSeller.test.tsx` | N/A (new) | import failed (module missing) | 5/5 | ok+partial, in-flight, re-entry ignored, WebOrderError, generic + reset | none |
| 4.2 | `list/OrderFailureList.test.tsx` | `BulkApproveResultModal.test.tsx` 4/4 | import failed | 2/2 + bulk modal 4/4 after extraction | empty vs ReactNode reasons | extraction itself |
| 4.3 | `list/AssignSellerModal.test.tsx` | N/A (new) | import failed | 7/7 (with i18n) | closed, width, options, single, bulk partial, disabled while running, whole-call error | none |
| 4.4 | `OrderListView.web.test.tsx` | 20/20 | 2 of 3 new failed (no dialog / no bulk button; the "no canApprove" one already passed) | 22/22 | row vs bulk, partial result, refresh list/counts/badges, selection cleared, no canApprove | none |
| 4.5 | `list/ordersListI18n.test.ts` | 107 | modal tests would show raw keys | parity + no `[EN]` + en != es pass | n/a | none |

### Deviations / notes
- Bulk bar label is the existing `orders.list.actions.assignSeller` ("Asignar vendedor"); the count is already shown by the bar itself ("N pedidos seleccionados"), so no extra key.
- Per-order failure reasons reuse `orders.web.errors.*` (WA001 -> "El pedido ya fue aprobado o rechazado."). That text is slightly off for Approved/In Preparation orders that moved to a non-assignable status; worth a wording tweak of `invalid_status` or a dedicated key in a follow-up.
- OrderListView test mock gained `assignSeller`.

## Next
Batch 5 (verification + QA: full vitest, tsc/eslint, manual QA, post-deploy SQL).
