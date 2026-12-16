# Design: Rediseño R5a — Perfil del cliente

## Technical Approach

New container `CustomerProfileView` at `/clientes/:id` composes three independent blocks (customer, KPIs, history), each driven by `useHomeQuery` (seq guard, retry) and wrapped in `HomeBlock`. Rules live in pure, `now`-injected helpers on top of `src/utils/svTime.ts`. Mutations reuse existing hooks (`useCustomerManagement`, link controls, `useOrderActions`) with additive callbacks. No DB/RLS changes. `viewTitle` already resolves `/clientes/:id` to "Clientes" via prefix fallback (no change).

## Architecture Decisions

| # | Decision | Alternatives | Rationale |
|---|----------|--------------|-----------|
| D1 | Folder `src/ui/features/customers/profile/` | `reports/home`-style top-level | Screaming architecture by domain; R4b lives next door |
| D2 | Reuse `useHomeQuery` + `HomeBlock` (import from `reports/home`) | Copy, or promote to `src/hooks` | Proven seq/retry/stale semantics; `home.error.*` texts are generic. Promotion deferred (churn in R6a tests) |
| D3 | `customerService.getCustomerById(id)`: `.eq('id').is('deleted_at',null).maybeSingle()` with seller embed; UUID regex guard first → `null` | `getCustomers` with filter | `null` = not found OR RLS-hidden (no existence leak); malformed id avoids PostgREST 22P02 |
| D4 | Page access: `useCustomersAccess()` (one `getMyPermissions`, `{canView,isReady}`) | `usePermission('clientes')` | `usePermission` cannot tell loading from denied |
| D5 | KPI source `orderService.getCustomerSaleFacts(customerId)`: `select('created_at,total_amount')`, `.in('status', ORDER_SALE_STATUSES)`, order `created_at,id`, `.range` chunks of 1000 until short page | RPC; `getCustomerStats` | 0 migrations; guards the 1000 cap; `getCustomerStats` (includes Pending) stays for the legacy modal |
| D6 | History `orderService.getCustomerOrderHistory(tenantId, customerId, page, 10)`: `ORDER_LIST_SELECT + order_items(quantity, products(name,caliber,quality))`, `.neq('status','Draft')`, `count:'exact'` | `getOrders` (`withItems`) | `getOrders` cannot exclude Draft and `withItems` embeds stock; rows stay `OrderDTO`-compatible for duplicate/PDF |
| D7 | Cadence: distinct SV days → gaps → median (rounded, ≥1); require ≥3 orders and ≥3 distinct days; weekday = unique mode, tie → none | Mean; raw orders | Median resists outliers; same-day orders are one purchase; tie avoids a false "normalmente" |
| D8 | Product count = distinct `lower(trim(name|caliber|quality))`, fallback `product_id` when embed is null | Raw lines | Accepted exploration Q12; several lots of one product are one product |
| D9 | Extract `CustomerFormModal` (presentational; props = `useCustomerManagement` return + `canAssignSeller`) | Inline edit in profile | One modal for list, profile and R4b. Adds read-only linked indicator. Hardcoded legacy strings stay (customers [EN] debt) |
| D10 | `useCustomerManagement({ onCustomerChanged })` optional; called after save/assign | Profile-specific hook | Additive; list behavior unchanged (store update kept) |
| D11 | Split `CustomerLinkControls` → `canManageCustomerLink(customer, roles)` + `useCustomerLinkFlow(customer,{onChanged})` (modal state + `LinkStoreAccountModal`/unlink `ConfirmModal`); list button keeps its UI | Duplicate logic in menu | Menu needs to trigger the same flow |
| D12 | Asignar vendedor = `AssignSellerModal` (select + `handleAssignSeller`) in `customers/components` | Inline select in header | Menu action needs a surface; R4b reuses it for single assignment |
| D13 | Desactivar/Reactivar = `ConfirmModal` → `customerService.updateCustomer(id,{status})` | Through edit modal | Explicit, one click, mirrors R4b decision |
| D14 | Row actions via `RowActionsMenu`; reuse `useOrderActions` (`handleDuplicateOrder(order, () => navigate('/resumen-pedido'))`, `handleViewOrder`) + render `PDFPreviewModal`/`ConfirmModal` as `OrderListView` | Re-implement | Behavior identical by construction |
| D15 | `formatMoney/formatInt` → `src/utils/numberFormat.ts`; update 5 importers; delete old file | Re-export shim | No dead indirection |
| D16 | Entry point until R4b: "Ver perfil" link in `CustomerHistoryModal` footer | URL only | Profile reachable after merge; modal otherwise untouched (open issue) |

## Data Flow

    CustomerProfileView(id)
      ├─ useCustomersAccess ── !canView ─→ NotFound
      ├─ useHomeQuery(getCustomerById) ─→ ProfileHeader + ProfileActionsMenu
      │        └─ null ─→ NotFound (KPIs/history not mounted)
      ├─ useHomeQuery(getCustomerSaleFacts) ─→ buildCustomerKpis(facts, now) ─→ ProfileKpis
      └─ useHomeQuery(getCustomerOrderHistory(page)) ─→ CustomerOrderHistory ─→ RowActionsMenu
                                                         └─ useOrderActions (duplicate / PDF)
    Edit/Assign/Link/Status success ─→ customer.retry() (+ customerStore update kept)

## File Changes

| File | Action |
|------|--------|
| `src/AdminApp.tsx` | Modify: lazy `/clientes/:id` |
| `customers/profile/CustomerProfileView.tsx` | Create: container |
| `profile/{ProfileHeader,ProfileActionsMenu,ProfileKpis,CustomerOrderHistory,ProfileNotFound}.tsx` | Create |
| `profile/customerKpis.ts`, `orderLineSummary.ts`, `profileFormat.ts` | Create: pure helpers |
| `profile/useCustomersAccess.ts` | Create |
| `customers/components/{CustomerFormModal,AssignSellerModal}.tsx` | Create |
| `customers/components/CustomerLinkControls.tsx` | Modify: D11 |
| `customers/components/CustomerHistoryModal.tsx` | Modify: D16 link |
| `customers/CustomerListView.tsx` | Modify: render `CustomerFormModal` |
| `customers/hooks/useCustomerManagement.ts` | Modify: D10 |
| `src/services/customerService.ts`, `orderService.ts` | Modify: additive reads |
| `src/utils/numberFormat.ts` (+test) | Create (moved); delete `products/list/format.ts` |
| `public/locales/{es,en}/common.json` | `customerProfile.*` |

## Interfaces / Contracts

```ts
export interface SaleFact { created_at: string; total_amount: number }
export interface CustomerKpis {
  totalAmount: number; saleCount: number;
  cadence: { days: number; weekday: number | null } | null; // weekday 0=Sun (SV)
  lastSale: { iso: string; daysAgo: number } | null;
}
export function buildCustomerKpis(facts: SaleFact[], now: Date): CustomerKpis;
export function summarizeLines(items: { quantity: number; product_id?: string; products?: { name: string; caliber?: string|null; quality?: string|null } | null }[]): { products: number; boxes: number };
export function addressLines(c: Pick<Customer,'municipality'|'department'|'address'>): { primary: string | null; secondary: string | null };
```

## Testing Strategy

| Layer | What | Approach |
|-------|------|----------|
| Characterization | List create/edit modal, seller select, link button | RTL on current code before extraction |
| Unit | KPIs, line summary, address, UUID guard, chunk loop | vitest, fixed `now`, mocked supabase chain |
| Hook | access, `onCustomerChanged`, link flow | renderHook |
| Integration | View states, menus by role, row actions, mobile | RTL, `i18nMock`, mocked services, `useMediaQuery` mock |

## Migration / Rollout

No migration required.

## Open Questions

- [x] D16 "Ver perfil" link in the history modal: ACCEPTED as the entry point until R4b (orchestrator).
- [x] Seller with `own` scope sees KPIs from their visible orders only (RLS): ACCEPTED (orchestrator).
- [x] Cadence display: median 7 days shows "cada semana" (i18n key `customerProfile.*`), otherwise "cada N días" (orchestrator).
