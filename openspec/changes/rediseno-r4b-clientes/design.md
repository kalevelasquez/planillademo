# Design: Rediseño R4b — Lista de Clientes

## Technical Approach

`CustomerListView` becomes a thin container over `customers/list/` (screaming architecture, mirrors `products/list/`). Data still comes from `customerStore` (pages, load-more, optimistic `updateCustomer`/`addCustomer` used by R5a hooks). Rules are pure functions; counts are an independent hook; bulk assignment is a pure runner over `customerService.updateCustomerSeller`. Builds on R5a: `CustomerFormModal`, `AssignSellerModal`, `useCustomerLinkFlow`/`canManageCustomerLink`, `addressLines`, `/clientes/:id`. Zero DB changes.

## Architecture Decisions

| # | Decision | Alternatives | Rationale |
|---|----------|--------------|-----------|
| D1 | Keep `customerStore` (no URL-as-state) | URL params like R2/R4a | R5a hooks and link flow mutate the store; URL migration doubles scope. Store survives navigation to the profile and back. Search seeds from `store.searchQuery` |
| D2 | Chip value ↔ filters via pure `chipToFilters`/`filtersToChip` (`''`,`mayoreo`,`cliente`,`empleado`,`inactivos`) | Separate status control | One control, PDF chips + accepted "Inactivos" |
| D3 | `customerService.getCustomerCounts({hideGuests})`: 7 parallel `count:'exact', head:true` (all, 3 price types, inactive, unassigned, eligible) | RPC `get_customer_counts` | No migration; head counts avoid the 1000 cap |
| D4 | Unassigned = `assigned_seller_id IS NULL`, `status='activo'`, `source IS NULL`, not deleted — independent of the guests toggle | Include inactive | Matches what bulk can fix; inactive customers do not order |
| D5 | Banner "Asignar en grupo" sets store filter `unassigned:true` (new `CustomerFilters` field → `.is('assigned_seller_id',null)`); banner switches to "Mostrando sin vendedor · Ver todos" | Auto-open modal over all unassigned ids | Accepted decision = checkboxes; user still reviews whom to assign |
| D6 | Bulk = `runBulkAssign(customers, sellerId, assignFn, {onProgress, isAborted})`, sequential, never throws, returns `{succeeded, failed:[{id,name}]}` | `Promise.all`; new RPC | Bounded load, progress + abort via existing `BulkActionBar`; same shape as `summarizeAssignResult` |
| D7 | New `BulkAssignSellerModal` (customers/list) | Reuse orders `AssignSellerModal` | Orders modal is bound to `orderService.assignSeller` RPC and order numbers. Seller options = same source as single assign (`useCustomerManagement().sellers`, role `vendedor`) |
| D8 | Single assign = R5a `AssignSellerModal`; inline `<select>` removed | Keep inline select | PDF puts it in the menu; one surface for list and profile |
| D9 | Extract `useCustomerStatusChange()` from `ProfileActionsMenu` → `{request(customer, next), modal}` | Duplicate ConfirmModal logic | Same i18n (`customerProfile.status.*`), same toast/error; supports BOTH directions: `inactivo` (Desactivar) and `activo` (Reactivar, resolution 2); the profile menu and the list row menu share it |
| D10 | Remove `CustomerHistoryModal` (+ R5a profileLink test, D16 link); "Historial de pedidos" navigates to `/clientes/:id` | Keep modal | Profile is a superset (D2 KPIs, paginated history); modal stats include Pending (inconsistent with D2) and show only 5 orders. Delete `orderService.getCustomerStats` if no other consumer |
| D11 | `useMediaQuery('(min-width: 1024px)')` → `CustomersTable` OR `CustomerCards` | CSS `hidden lg:` | R4a pattern; no duplicated DOM (tests stop counting 2 badges) |
| D12 | Per-row `CustomerRowMenu` owns `useCustomerLinkFlow(customer)` | Lift to container | Hook is per customer (R5a `CustomerLinkControls` precedent) |
| D13 | Badges: Mayoreo `info`, Cliente `ok`, Empleado `accent` | New pink token | No new tokens; Tailwind literal classes only |
| D14 | Vendedor column always visible (read-only); actions gated by `canAssignSeller` | Hide for vendedor | PDF shows it; data is already returned by RLS |

## Data Flow

    CustomerListView
     ├─ customerStore.fetchCustomers/fetchPage(page, q, filters{hideGuests, price_type, status, unassigned})
     ├─ useCustomerCounts(hideGuests, refreshKey) ─→ CustomerChips + UnassignedBanner
     ├─ selection: Set<id> (reset on chip/search/guests/page)
     ├─ CustomersTable | CustomerCards ─→ CustomerRowMenu
     │     ├─ Hacer pedido → orderStore.setCustomer → /catalogo
     │     ├─ Asignar → AssignSellerModal → mgmt.handleAssignSeller
     │     ├─ Historial / name → /clientes/:id
     │     ├─ Editar → mgmt.openEditModal → CustomerFormModal
     │     ├─ Vincular → useCustomerLinkFlow
     │     └─ Desactivar → useCustomerStatusChange
     └─ BulkActionBar → BulkAssignSellerModal → runBulkAssign → summary
    any success → refreshKey++ (counts) ; bulk/status → fetchPage(current)

## File Changes

| File | Action |
|------|--------|
| `customers/CustomerListView.tsx` | Rewrite container |
| `customers/list/customerListRules.ts` | Create: chip mapping (`chipToFilters`, `filtersToChip`, `applyChip`, `CUSTOMER_CHIPS`), `customerCity`, `isBulkEligible`, `allEligibleSelected`, `buildCustomerMenuItems`, `priceBadgeVariant`, `bannerMode` |
| `orders/list/BulkActionBar.tsx` | Modify: optional `selectedLabel?: string` prop (overrides the orders-specific "N pedidos seleccionados" text; +`BulkActionBar.selectedLabel.test.tsx`) |
| `customers/CustomerListView.acl.test.tsx` | Create: container ACL tests (the old `CustomerListView.test.tsx` stays as the E4.3 guests suite) |
| `customers/CustomerListView.{test,email.test,modal.characterization.test,characterization.test}.tsx` | Modify: `getCustomerCounts` + ToastContext mocks, row-menu triggers, single-DOM counts |
| `customers/list/customersListI18n.test.ts` | Create: parity, no `[EN]`, used keys exist, PDF copy values |
| `customers/list/customerBulkAssign.ts` | Create: runner |
| `customers/list/useCustomerCounts.ts` | Create (seq guard) |
| `customers/list/{CustomerChips,UnassignedBanner,CustomerRowParts,CustomersTable,CustomerCards,CustomerRowMenu,BulkAssignSellerModal}.tsx` | Create |
| `customers/hooks/useCustomerStatusChange.tsx` | Create (from R5a) |
| `customers/profile/ProfileActionsMenu.tsx` | Modify: use D9 hook |
| `customers/components/CustomerHistoryModal*.tsx` | Delete |
| `src/services/customerService.ts` | Modify: `unassigned` filter, `getCustomerCounts` |
| `src/services/orderService.ts` | Modify: dropped `getCustomerStats` (no consumer left) |
| `customers/profile/customerProfileI18n.test.ts` | Modify: modal removed from file list, `view_profile` dropped (`customers.view_profile` removed from es/en) |
| `public/locales/{es,en}/common.json` | `customers.list.*` |

## Interfaces / Contracts

```ts
export type CustomerChip = '' | 'mayoreo' | 'cliente' | 'empleado' | 'inactivos';
export interface CustomerFilters { /* existing */ unassigned?: boolean }
export interface CustomerCounts { all: number; mayoreo: number; cliente: number; empleado: number; inactive: number; unassigned: number; eligible: number } // 7 head counts; `eligible` drives bannerMode 'all'
export interface BulkAssignResult { succeeded: number; failed: { id: string; name: string }[]; aborted: boolean }
export function runBulkAssign(
  targets: Pick<Customer,'id'|'business_name'>[], sellerId: string,
  assign: (id: string, sellerId: string) => Promise<void>,
  opts?: { onProgress?: (done: number) => void; isAborted?: () => boolean },
): Promise<BulkAssignResult>;
```

## Testing Strategy

| Layer | What | Approach |
|-------|------|----------|
| Characterization | Current list (post-R5a): guests toggle, search, pagination/load-more, create/edit modal, Pedido, link button by role | RTL before rewrite; later adapt triggers only |
| Unit | rules, runner (partial failure, abort), service filters/counts | vitest, mocked supabase chain |
| Hook | counts (stale response, refresh), status change | renderHook |
| Integration | chips, banner, menu by role, bulk flow, deactivate, mobile (in `CustomerListView.acl.test.tsx`) | RTL + `i18nMock`, `useMediaQuery` mock |
| i18n | es/en parity, no `[EN]` in `customers.list` | test like `customerProfileI18n.test.ts` |

## Migration / Rollout

No migration required.

## Open Questions (resolved by the orchestrator at apply)

- [x] Banner copy: "N clientes sin vendedor" normally; when ALL eligible customers lack a seller → "Ningún cliente tiene vendedor asignado" (PDF). Implemented as extra `eligible` count (7 head counts, not 6) and pure `bannerMode(counts, perms)` → `hidden | some | all`. `CustomerCounts` gains `eligible` (active, non-guest, non-deleted).
- [x] Menu "Reactivar": inactive rows get Reactivar (not destructive) instead of Desactivar, via the shared `useCustomerStatusChange` (now supports both `inactivo` and `activo` requests). Spec ACL-07/08 updated accordingly.

## Apply notes (Batches 0-2)

Verified R5a APIs (match the plan): `AssignSellerModal({isOpen, customer, sellers, isSaving, hasError, onClose, onAssign})`; `useCustomerLinkFlow(customer, {onChanged}) → {isLinked, startLink, startUnlink, modals}`; `canManageCustomerLink(customer, {isAdmin,isSupervisor})`; `useCustomerManagement({onCustomerChanged})` where `handleAssignSeller` resolves `boolean`; `ProfileActionsMenu` holds the status ConfirmModal inline (to be extracted in Batch 3, i18n `customerProfile.status.*`).

Deviations / refinements decided while implementing:
- `getCustomerCounts` = 7 queries (adds `eligible`). `all/price/inactive` honour `hideGuests`; `unassigned/eligible` ALWAYS add `source IS NULL` + `status='activo'` (D4).
- `BulkAssignResult` gains `aborted: boolean` (summary can say the run was stopped).
- `customerListRules` also exports `applyChip(filters, chip)` (keeps only `hideGuests`; resets precio/estado/`unassigned`), `bannerMode`, `CUSTOMER_CHIPS`. `buildCustomerMenuItems` returns i18n-free `{id, tone?, separatorBefore?}` entries (ids: order, assign, history, edit, link, unlink, deactivate, reactivate); components map labels/icons.
- Characterization: `orderStore` selected customer key is `selectedCustomer`; the current list renders BOTH mobile and desktop DOM (CSS-hidden), so assertions use `getAllBy*`. After Batch 5 (`useMediaQuery`) triggers get adapted only.
