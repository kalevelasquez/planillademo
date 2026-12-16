# Tasks: Rediseño R4b — Lista de Clientes

Strict TDD: RED → GREEN → REFACTOR per task. Paths under `src/ui/features/customers/` unless noted.

## Orchestrator resolutions (recorded at apply, supersede design open questions)

1. Banner: "N clientes sin vendedor" normally; when ALL eligible customers (active, non-guest) lack a seller, "Ningún cliente tiene vendedor asignado" (PDF wording). Needs an extra count (`eligible`) → 7 head counts; pure `bannerMode(counts, perms)` → `hidden | some | all`.
2. List row menu offers "Reactivar" for inactive customers (instead of Desactivar), via the shared `useCustomerStatusChange` (Batch 3).
3. "Asignar en grupo" = unassigned filter + checkboxes (as designed, D5).

## Batch 0: Gate

- [x] 0.1 `git fetch` + `git merge --ff-only origin/main` OK (f6d53f4 → a6f6e79, R5a merged). Confirmed present: `components/{CustomerFormModal,AssignSellerModal,useCustomerLinkFlow,customerLinkRules}`, `profile/*`, `src/utils/numberFormat.ts`. R5a APIs match the design (see design "Verified R5a APIs").
- [x] 0.2 Baseline: targeted `npx vitest run src/ui/features/customers src/services/customerService src/store/customerStore` = 28 files / 219 tests passing; `npx tsc --noEmit -p tsconfig.app.json` clean. Full suite is run once at the end (Batch 7) to avoid contention with another worktree.

## Batch 1: Characterization (current list, must pass before changes)

- [x] 1.1 `CustomerListView.characterization.test.tsx` (10 tests, all passing against the CURRENT list): search calls `getCustomers(1,'x',…)` (+ a 2nd distinct term); Pedido sets `selectedCustomer` + `/catalogo` (row 1 and row 2); link control only for admin/supervisor (+ Desvincular when linked). Nuevo cliente / edit-prefilled are already characterized by R5a's `CustomerListView.modal.characterization.test.tsx`; guests toggle by existing `CustomerListView.test.tsx` (kept untouched).
- [x] 1.2 Pagination: desktop page 2 REPLACES (`fetchPage`), mobile "Cargar más clientes" ACCUMULATES (`fetchCustomers`), asserted via store contents.

## Batch 2: Service + pure rules

- [x] 2.1 `src/services/customerService.counts.test.ts` (13 tests): `unassigned` filter → `.is('assigned_seller_id',null)`; `getCustomerCounts` issues 7 head counts (guest flag, D4 predicate, deleted excluded, null→0, error propagated).
- [x] 2.2 `list/customerListRules.test.ts` (35 tests): chip↔filters, `applyChip`, `customerCity` fallback, `isBulkEligible` (guest false), `buildCustomerMenuItems` by perms/status (incl. Reactivar), badge variants, `bannerMode`.
- [x] 2.3 `list/customerBulkAssign.test.ts` (9 tests): all ok; partial failure names; abort stops; progress calls; sequential; never throws.

### TDD Cycle Evidence (Batches 0-2)

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 0.x | (baseline) | - | 28 files / 219/219 + tsc clean | - | - | - | - |
| 1.1 | `CustomerListView.characterization.test.tsx` | Integration (approval) | ✅ 28f/219 | ✅ Written; first run 2 FAIL (wrong store key `customer` vs `selectedCustomer`) + unhandled `scrollIntoView` in jsdom → fixed the TEST (characterization pins current behavior) | ✅ 10/10 passed (execution) | ✅ 2 search terms, 2 rows, 4 role/link cases | ➖ None needed |
| 1.2 | same file | Integration (approval) | ✅ (shared) | ✅ Written (same run) | ✅ replace vs accumulate asserted on store | ✅ desktop + mobile paths | ➖ None needed |
| 2.1 | `customerService.counts.test.ts` | Unit (mocked supabase chain) | ✅ 3 existing service files, 47/47 | ✅ Executed: 10 FAIL / 3 pass (`getCustomerCounts is not a function`; the 3 negative cases passed trivially and are exercised after GREEN) | ✅ 4 files / 60/60 | ✅ hideGuests true/false, 7 query predicates, null→0, error | ✅ typed `HeadQuery` instead of `any` (tsc + eslint clean on new code) |
| 2.2 | `list/customerListRules.test.ts` | Unit (pure) | N/A (new) | ✅ Executed: import of `./customerListRules` failed (module missing) | ✅ 35/35 | ✅ every chip, both city fallbacks, 6 menu variants, 3 price variants, 5 banner modes | ✅ `filtersToChip` widened to `CustomerFilters` (tsc fix) |
| 2.3 | `list/customerBulkAssign.test.ts` | Unit (pure async) | N/A (new) | ✅ Executed: module missing | ✅ 9/9 | ✅ ok / partial / all-fail / abort mid / abort initial / empty / sequential / throwing onProgress | ➖ None needed |

Batch 0-2 verification: `npx vitest run src/services/customerService src/ui/features/customers/list src/ui/features/customers/CustomerListView` → 10 files / 131 tests passing; `tsc --noEmit -p tsconfig.app.json` exit 0. ESLint on new files clean (the 2 remaining `no-explicit-any` hits in `customerService.ts` are pre-existing in `updateCustomer`).

## Batch 3: Hooks

- [x] 3.1 RED/GREEN `list/useCustomerCounts.test.tsx`: loading "—", error, refreshKey refetch, stale response ignored.
- [x] 3.2 RED/GREEN `hooks/useCustomerStatusChange.test.tsx` (confirm → `updateCustomer(id,{status})` + store + toast; cancel = no call; supports BOTH `inactivo` (Desactivar) and `activo` (Reactivar) per resolution 2); REFACTOR `profile/ProfileActionsMenu.tsx` to use it; profile tests stay green.

## Batch 4: Components

- [x] 4.1 `list/CustomerChips` (counts, single-select, "—").
- [x] 4.2 `list/UnassignedBanner` (hidden N=0 or no perm; "Asignar en grupo"; "Ver todos" state).
- [x] 4.3 `list/CustomerRowParts` (avatar, name link, badges, phone+WhatsApp, Ciudad, price chip + planilla note, seller/"Sin asignar", inactive dim).
- [x] 4.4 `list/CustomerRowMenu` (items by role, each action callback, link flow, sheet/popover).
- [x] 4.5 `list/CustomersTable` + `list/CustomerCards` (checkbox column only with perm, guest disabled, select-all eligible).
- [x] 4.6 `list/BulkAssignSellerModal` (seller required, progress, summary + failed names, close → onFinished).
- Extra: `orders/list/BulkActionBar` gained optional `selectedLabel` prop (shared component; +`BulkActionBar.selectedLabel.test.tsx`).

## Batch 5: Container

- [x] 5.1 RED `CustomerListView.acl.test.tsx` (23 tests; DEVIATION: separate file because the old `CustomerListView.test.tsx` is the E4.3 guests suite).
- [x] 5.2 GREEN rewrite `CustomerListView.tsx` with `useMediaQuery('(min-width: 1024px)')` single DOM; banner, chips, bulk, modals; seeded search; unassigned filter.
- [x] 5.3 Adapted old tests: `getCustomerCounts` + ToastContext mocks, menu triggers, single-DOM counts (Vinculado 3→2, guest badge 2→1), desktop paging via `useMediaQuery` mock.

## Batch 6: i18n + cleanup

- [x] 6.1 RED/GREEN `list/customersListI18n.test.ts`: es/en parity, no `[EN]`, keys used exist; `customers.list.*` added (real English, plural `_one/_other` for banner.some, bulk.selected, bulk.description).
- [x] 6.2 Deleted `components/CustomerHistoryModal.tsx` + `.profileLink.test.tsx`; removed `orderService.getCustomerStats` (no consumer left); removed `customers.view_profile` (es/en); updated `profile/customerProfileI18n.test.ts`.

## Batch 7: Verify

- [x] 7.1 Full `npx vitest run`: 300 files, 3557 pass / 1 fail (accepted `excelUtils` 'Manzana'); `tsc --noEmit -p tsconfig.app.json` exit 0; ESLint on changed files: only pre-existing `no-explicit-any` (`customerService.ts:289` updateCustomer, `orderService.ts:834/837`); no `supabase/migrations` in `git status`.

### TDD Cycle Evidence (Batches 3-6)

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 3.1 | `list/useCustomerCounts.test.tsx` | Hook | N/A (new) | Executed: module missing | 6/6 | loading, error, refreshKey keeps previous, hideGuests invalidates, stale response ignored | None |
| 3.2 | `hooks/useCustomerStatusChange.test.tsx` + R5a profile tests | Hook + integration | 13 profile files green | Executed: module missing | 13 files / 104 tests | inactivo, activo, cancel, error, toast | `ProfileActionsMenu` now uses the hook |
| 4.0 | `BulkActionBar.selectedLabel.test.tsx` | Component | existing orders tests | Executed: selectedLabel test failed | 2/2 | default vs custom label | None |
| 4.1-4.6 | `list/*.test.tsx` | Component | N/A (new) | Executed: 6 modules missing | 11 files / 105 tests | roles, guests, inactive, sheet vs popover, bulk phases | defensive guest guard in table + cards |
| 5.1/5.2 | `CustomerListView.acl.test.tsx` | Integration | characterization 10/10 | Executed: 23/23 failed on old container | 23/23 | chips, banner modes, bulk partial failure, deactivate/reactivate, seller role, mobile vs desktop | None |
| 5.3 | 4 old CustomerListView suites | Integration | red after rewrite (28 failing) | n/a (adaptation) | 50/50 | - | - |
| 6.1 | `list/customersListI18n.test.ts` | Unit | N/A | Executed: 5/6 failed (block missing) | 6/6 + `enLocalePlaceholders` green | parity, no [EN], used keys, dynamic keys, interpolation | None |
| 6.2 | `profile/customerProfileI18n.test.ts` | Unit | green | n/a (deletion) | green | - | - |
