# Tasks: Rediseño R5a — Perfil del cliente

Strict TDD: RED → GREEN → refactor. Test: `npx vitest run <path>`. Typecheck: `npx tsc --noEmit -p tsconfig.app.json`. Accepted failure: `src/utils/excelUtils.test.ts` 'Manzana'. No build, commit, migrations. `cust/` = `src/ui/features/customers/`, `prof/` = `cust/profile/`. Spec IDs = ACP-xx; design = Dx.

## Batch 0: Setup

- [x] 0.1 Worktree `../planilla-r5`, branch `feat/rediseno-r5a-perfil` from `origin/main` (e025eeb), `npm ci`, exploration copied. (Done in planning.)

## Batch 1: Characterization (green on current code)

- [x] 1.1 `cust/CustomerListView.modal.characterization.test.tsx` (real `useCustomerManagement`, mocked services/`usePermissions`): create opens empty; edit prefills all fields incl. email/notes; seller select only with `canAssignSeller`; submit calls `updateCustomer`/`createCustomer`; error text shown.
- [x] 1.2 `cust/components/CustomerLinkControls.test.tsx`: add cases pinning hidden-for-guest, hidden-for-store-created, link vs unlink button.

## Batch 2: Refactors (behavior-preserving)

- [x] 2.1 Move `formatMoney/formatInt` + test to `src/utils/numberFormat.ts`; update importers (7 files, not 5); delete `products/list/format.ts` (D15).
- [x] 2.2 Extract `cust/components/CustomerFormModal.tsx`; `CustomerListView` renders it; 1.1 stays green (D9).
- [x] 2.3 RED/GREEN linked-account read-only indicator in `CustomerFormModal` (ACP-03 Edit scenario). Reuses `LinkedBadge` ("Vinculado", no new i18n); the list passes `linkedAt` from its `customers` by `formData.id` (the profile must pass `customer.linked_at`).
- [x] 2.4 RED/GREEN `useCustomerManagement({ onCustomerChanged })` after save/assign; store update kept (D10). Signature `onCustomerChanged?: () => void`.
- [x] 2.5 Split `CustomerLinkControls` into `canManageCustomerLink` (`components/customerLinkRules.ts`) + `useCustomerLinkFlow(customer, { onChanged })` (`components/useCustomerLinkFlow.tsx`, returns `{ isLinked, startLink, startUnlink, modals }`); 1.2 green (D11).

## Batch 3: Helpers, services, hooks

- [x] 3.1 RED/GREEN `prof/customerKpis.ts` (orchestrator: when the median is 7 days the UI shows "cada semana" via an i18n key, otherwise "cada N días"; seller with `own` scope sees KPIs from only the orders RLS lets them see): totals, median, ≥3 orders/days, SV weekday (Tue 03:00 UTC = Mon), tie → null, daysAgo 0/20, empty (ACP-04/05/06).
- [x] 3.2 RED/GREEN `prof/orderLineSummary.ts`: identity dedupe, fallback `product_id`, "2 productos · 6 cajas" (ACP-07).
- [x] 3.3 RED/GREEN `prof/profileFormat.ts`: `addressLines`, `isUuid` (re-exported from `src/utils/uuid.ts`), `formatMonthYear`, `formatSvShortDate`, `weekdayName` (ACP-01/02).
- [x] 3.4 RED/GREEN `customerService.getCustomerById` (+test): select/embed, `deleted_at` null, `maybeSingle`, malformed id → null without query (D3).
- [x] 3.5 RED/GREEN `orderService.getCustomerSaleFacts` (+test): D2 `in`, chunk loop 1000+250 (D5).
- [x] 3.6 RED/GREEN `orderService.getCustomerOrderHistory` (+test): `neq Draft`, range page 2 = 10–19, count, items embed (D6).
- [x] 3.7 RED/GREEN `prof/useCustomersAccess.ts` (no args; reads `useAuthStore().profile`) (+test): loading, allowed, denied, error (D4).

## Batch 4: UI

- [x] 4.1 RED/GREEN `prof/ProfileHeader.tsx`: chips, badges, subtitle with/without cadence, address, "Sin asignar", WhatsApp (ACP-02).
- [x] 4.2 RED/GREEN `cust/components/AssignSellerModal.tsx` (D12).
- [x] 4.3 RED/GREEN `prof/ProfileActionsMenu.tsx`: items by role, Editar/Asignar/Vincular/Desactivar confirm → `onChanged` (ACP-03, D13).
- [x] 4.4 RED/GREEN `prof/ProfileKpis.tsx`: three `StatCard`s, "Sin datos suficientes", "Aún no tiene compras", neutral hint (ACP-04–06).
- [x] 4.5 RED/GREEN `prof/CustomerOrderHistory.tsx`: rows, count, pagination, row click, menu no-navigate, Volver a pedir/PDF via `useOrderActions` (ACP-07/08, D14).
- [x] 4.6 RED/GREEN `prof/CustomerProfileView.tsx` + `ProfileNotFound`: states, independent block errors, no recurring controls, "Hacer pedido" (ACP-01/08/09).
- [x] 4.7 Mobile: blocks stack in one column (grid only from `md`), menus use `presentation='sheet'` below `lg` via `useMediaQuery` (mocked `true`/desktop in 4.3/4.5 tests; the sheet branch is a single-prop switch to the already-tested `RowActionsMenu`). No dedicated mobile test: the manual 390px check stays in 6.4.
- [x] 4.8 Wire lazy route in `src/AdminApp.tsx`; RED/GREEN "Ver perfil" link in `CustomerHistoryModal` (D16; ACCEPTED by orchestrator as the entry point until R4b).

## Batch 5: i18n and cleanup

- [x] 5.1 RED/GREEN `customerProfile.*` in `public/locales/{es,en}/common.json` (real EN, plurals) + `prof/customerProfileI18n.test.ts`; run `src/config/enLocalePlaceholders.test.ts`.
- [x] 5.2 Cleanup: `rg` stale `products/list/format` imports; confirm no recurring strings; comment the RLS-scoped KPI caveat.

## Batch 6: Verification

- [x] 6.1 (3161 passed / 1 'Manzana', 266 files) `npx vitest run` full (only 'Manzana' allowed).
- [x] 6.2 (exit 0) `npx tsc --noEmit -p tsconfig.app.json` clean.
- [x] 6.3 (only pre-existing `no-explicit-any`/exhaustive-deps findings; new files clean) `npx eslint src/ui/features/customers src/services src/utils src/ui/features/products src/ui/features/reports`.
- [x] 6.5 Verify fixes W1-W4 and S1-S4 (see "Verify fixes" and the TDD table below); full suite and tsc re-run at the end.
- [ ] 6.4 Manual QA (humano): admin/supervisor/vendedor; cliente inexistente; editar/asignar/vincular/desactivar; Volver a pedir; Ver PDF; móvil 390px; es/en; pedido entre 18:00–24:00 SV cuenta en el día SV.

## Verify fixes (post-verify round)

W2 mobile branch of `ProfileActionsMenu` and `CustomerOrderHistory` tested (`useMediaQuery` false => `data-presentation="sheet"`, true => `popover`). W3 "history fails alone" tested (header + KPIs stay, history error + retry works). W4 i18n: "Ver perfil" (`customers.view_profile`), notes label/placeholder in `CustomerFormModal` (`customers.input_notes*`), hook toasts (`customers.toast_*`, Spanish text unchanged so the list characterization tests stay green), and real English for the 31 `customers.*` keys the edit modal displays (the `customers` namespace keeps other `[EN]` keys, so the ratchet list is unchanged and `enLocalePlaceholders` passes). Out of scope and left as is: `useOrderActions` duplicate confirm, `Pagination` aria-labels. S1 history order now `created_at desc, id desc`. S2 `handleAssignSeller` resolves `true/false` (list ignores it), `AssignSellerModal` stays open and shows `customerProfile.assign.error` on failure. S3 history row is `role="link"`, `tabIndex=0`, Enter/Space (only for events on the row itself, not the nested menu). S4 page is keyed by `:id`, so it returns to 1 when the id changes.

## TDD Cycle Evidence (honest audit trail)

"RED run" = the test file was executed before the production code and the failure was read. "RED not run" = the test was written first or in the same step but never executed (or its output not inspected) before the implementation; those tests assert real behaviour and pass now, but the RED step is NOT proven.

| Task | Test file(s) | RED | GREEN | Notes |
|---|---|---|---|---|
| 1.1, 1.2 | `CustomerListView.modal.characterization.test.tsx`, `CustomerLinkControls.test.tsx` | n/a (characterization, written on current code) | pass | Safety net before the refactors |
| 2.1 | `numberFormat.test.ts` | not individually logged | pass | Moved existing test; importers updated |
| 2.2 | (1.1 stays green) | n/a (behaviour-preserving extraction) | pass | |
| 2.3 | `CustomerFormModal.test.tsx` | run (production code was reverted, RED confirmed, then re-added) | pass | |
| 2.4 | `useCustomerManagement.onCustomerChanged.test.ts` | not individually logged | pass | |
| 2.5 | `customerLinkRules.test.ts`, `useCustomerLinkFlow.test.tsx`, 1.2 stays green | not individually logged | pass | |
| 3.1, 3.2, 3.3 | `customerKpis`, `orderLineSummary`, `profileFormat` tests | RED not run (green on first run after implementation) | pass | Pure helpers |
| 3.4-3.6 | `customerService.byId.test.ts`, `orderService.customerProfile.test.ts` | run (12 failed: functions missing) | pass | |
| 3.7 | `useCustomersAccess.test.tsx` | run (module missing) | pass | |
| 4.1 | `ProfileHeader.test.tsx` | run (module missing) | pass | `weekdayName` (+ `profileFormat.weekday.test.ts`): RED not run |
| 4.2 | `AssignSellerModal.test.tsx` | run (module missing) | pass | |
| 4.3 | `ProfileActionsMenu.test.tsx` | RED not run | pass | Written first, never executed before the component |
| 4.4 | `ProfileKpis.test.tsx` | run (module missing) | pass | |
| 4.5 | `CustomerOrderHistory.test.tsx` | RED not run (run executed, output not inspected) | pass | |
| 4.6 | `CustomerProfileView.test.tsx` | RED not run (run executed, output not inspected) | pass | One assertion was fixed in the test afterwards |
| 4.7 | none (until the fix round) | n/a | n/a | Covered in the fix round (W2) |
| 4.8 | `CustomerHistoryModal.profileLink.test.tsx` | RED not run (output not inspected) | pass | Route wiring in `AdminApp.tsx` has no dedicated test |
| 5.1 | `customerProfileI18n.test.ts` | RED not run (keys were added before the test) | pass | Extended in the fix round with RED run |
| Fix S1 | `orderService.customerProfile.test.ts` | run (failed: only `created_at` order) | pass | |
| Fix S2 | `AssignSellerModal.test.tsx` (`hasError`), `ProfileActionsMenu.test.tsx` (stays open on failure), `useCustomerManagement.onCustomerChanged.test.ts` (true/false) | run (failed) | pass | |
| Fix S3 | `CustomerOrderHistory.test.tsx` (keyboard) | run (failed) | pass | The "Enter in the menu trigger" case passed immediately (guard) |
| Fix S4 | `CustomerProfileView.test.tsx` (page reset on `:id`) | run (failed) | pass | |
| Fix W4 | `customerProfileI18n.test.ts` (required keys, no hardcoded text), hook toasts in EN | run (failed) | pass | |
| Fix W2 | `ProfileActionsMenu.test.tsx`, `CustomerOrderHistory.test.tsx` (sheet vs popover) | run, but passed immediately | pass | Characterization of existing behaviour, not a RED/GREEN |
| Fix W3 | `CustomerProfileView.test.tsx` (history fails alone) | run, but passed immediately | pass | Characterization of existing behaviour |

Fix round RED run: 9 failures across 7 files before any production change; GREEN: 26 files / 181 tests in `src/ui/features/customers` + order service + placeholder ratchet.
