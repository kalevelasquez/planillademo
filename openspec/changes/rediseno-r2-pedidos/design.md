# Design: Rediseño R2a — Pantalla Pedidos

## Technical Approach

`/pedidos` becomes one screen driven by **URL state** (tab, search, filters, page). `OrderListView` is a thin container; presentation lives in `src/ui/features/orders/list/`. All decision logic (tab→query, search sanitization, availability, waiting time, row actions, bulk runner, URL parse) lives in **pure modules** tested first (Strict TDD). Server stays authoritative: single and bulk approve both go through `approve_web_order`. No migrations.

## Architecture Decisions

| Decision | Choice | Rejected | Rationale |
|---|---|---|---|
| State source | `useSearchParams` = single source (`tab, q, canal, desde, hasta, vendedor, page, customer_id`) parsed by pure `parseOrderListParams` | local `useState` (today) | Bell/redirect deep-links, back button works, no setState-in-effect to reset page |
| Per-query UI state (selection, expanded row) | Store `{ key, value }`; value ignored when `key !== queryKey` | effect that resets on change | ESLint forbids setState in effects; reset is derived |
| Search debounce | Input local state; timeout ref in `onChange` writes `q` + `page=1` | `useDebounce` + effect | Same lint rule |
| Query shape | Extend `OrderFilters` (`channel`, `sellerId: string \| 'none'`, `ascending`, `withItems`) + shared `applyOrderFilters` for `getOrders`/`getAllOrders` | new RPC | Zero DB; kills duplicated filter code; `CustomerHistoryModal` caller unchanged |
| Counts | `countTabCounts(tenantId)` = `Promise.all` of `countByStatus` ×6 + `countByStatus(t)` with optional status (Todos) | count RPC | Head-only, already tested; after mutations also `navBadgesStore.refresh` |
| Bulk approve | Pure `runBulkApprove(orders, approve, {signal, onProgress})`, sequential oldest-first, partial success, abortable between orders | RPC `approve_web_orders(uuid[])` | Per-order result, deterministic stock consumption, reuses `toWebOrderError` |
| Row actions | Pure `getOrderRowActions(order, ctx)` → `RowAction[]` (id, labelKey, icon, tone, disabledReasonKey, `separatorBefore`) | JSX conditionals (today, 2× duplicated desktop/mobile) | One rule set for table, card and sheet; R2b adds `assignSeller` by pushing one entry |
| Bulk bar | `BulkActionBar` takes `actions: BulkAction[]` | hard-coded button | R2b appends "Asignar vendedor" with no layout change |
| WebOrdersInbox | **Delete** component + test; `/pedidos/web` → `<Navigate to="/pedidos?tab=por-aprobar" replace/>` | keep unused | Dead code drifts; behavior moves to Por aprobar tab. Delete `listPendingWebOrders` + types if no other caller remains |
| Default tab | `por-aprobar` if `canApprove`, else `todos` (resolved after `isLoading`) | always por-aprobar | Vendedores can't approve; RLS hides unassigned web Pending |

## Data Flow

```
URL ─parseOrderListParams─▶ ListParams ─tabToQuery─▶ OrderFilters
   ▲                                                   │
   │ setSearchParams (tab/filter/page handlers)        ▼
OrderListView ◀── useOrderListQuery (seq guard, fetchedAt) ◀── orderService.getOrders
      │        ◀── useOrderTabCounts ◀── countByStatus ×7
      ├─▶ PendingOrdersTable / AllOrdersTable / OrderCard (presentational)
      └─▶ useBulkApprove ─runBulkApprove─▶ approveWebOrder ×N ─▶ refresh list+counts+navBadges
```

## Queries

- `ORDER_LIST_SELECT` adds `customers(..., address, department, municipality)`.
- Por aprobar only (`withItems`): `ORDER_LIST_SELECT + ', order_items(id, product_id, quantity, unit_price, total_price, products(id, name, caliber, quality, shipment_number, available_quantity, status))'`. Always `.eq('tenant_id')`; embeds inherit RLS.
- Canal: `web` → `.eq('origin','web').eq('channel','tienda')`; `whatsapp` → `.eq('channel','whatsapp')`. Vendedor: id → `.eq('seller_id')`, `'none'` → `.is('seller_id', null)`.
- Order: `created_at` asc for Pending, desc otherwise. `.range()` with fixed size 25.
- Search (`buildOrderSearch`): `sanitizeSearchTerm` strips `, ( ) * % \ :` and trims; customers pre-query `.or(business_name.ilike.%t%,contact_name.ilike.%t%[,phone.ilike.%digits%])` (phone only when ≥3 digits; DB stores `503XXXXXXXX`), limit 50, tenant filter; then `order_number.ilike OR customer_id.in.(...)`. Empty after sanitize → no filter.
- Sellers filter options: `useSellerOptions` → `userService.getUsers(tenantId)` filtered active.

## Interfaces / Contracts

```ts
type OrderTab = 'por-aprobar'|'borrador'|'aprobado'|'en-preparacion'|'entregado'|'cancelado'|'todos';
tabToQuery(tab): { status?: string; ascending: boolean; withItems: boolean }
computeAvailability(items): { kind:'ok' } | { kind:'short'; missingProducts: number; shortProductIds: Set<string> }
  // group by product_id, sum qty; short if sum > available_quantity || status !== 'active'
formatWaiting(createdAt, now): { value: number; unit:'min'|'h'|'d'; overdue: boolean } // overdue ≥ 1 day
formatRange(page, size, total): { from: number; to: number; total: number }
getOrderRowActions(order, ctx: { canApprove; canCancel; canDispatch }): RowAction[]
runBulkApprove(orders, approve, opts?): Promise<{ approved: WebOrderRef[]; failed: { ref; error: WebOrderError }[]; aborted: boolean }>
```

`now` = `fetchedAt` captured with the response (no `Date.now()` in render).

Action order (next step first, destructive last after separator): **Pending web** Aprobar, Ver detalle, Escribir por WhatsApp (`buildWhatsAppChatUrl`) | Rechazar. **Pending legacy internal** Aprobar disabled (`orders.list.legacyPendingReason`), Ver detalle | Cancelar. **Draft** Finalizar, Ver detalle, Duplicar | Eliminar. **Approved** Enviar a preparación (`startPreparation`, `canDispatch`), Enviar por WhatsApp, Ver PDF, Duplicar | Cancelar. **In Preparation** Ver en Despacho, Ver PDF, Enviar por WhatsApp | Cancelar. **Delivered** Ver PDF, Enviar por WhatsApp, Duplicar. **Cancelled** Ver PDF, Duplicar. Approve/reject/bulk need `canApprove`; `canCancel` = `userRoles` includes admin|supervisor (multi-role, replaces scalar `profile.role`).

## Primitives (`src/ui/components/`)

- `Tabs`: `role=tablist`, arrow-key roving focus, count pill (`formatBadgeCount`), `overflow-x-auto` on mobile.
- `RowActionsMenu`: trigger `…`, `createPortal(document.body)`, positioned from `getBoundingClientRect` (flip up near bottom), Escape/outside-click/arrow keys, `w-[14rem]`; `presentation: 'popover' | 'sheet'` (cards use sheet).
- `Checkbox`: controlled, `indeterminate` for header select-all.

Only web Pending rows are selectable. Mobile bulk bar: `fixed bottom-16 md:static` (above R1 bottom nav) + list `pb-40` while visible.

## File Changes

| File | Action |
|---|---|
| `src/ui/features/orders/list/{orderListParams,orderAvailability,orderWaiting,orderRowActions,bulkApprove}.ts` (+tests) | Create: pure rules |
| `src/services/orderSearch.ts` (+test) | Create: sanitize + `buildOrderSearch` + `applyOrderFilters` |
| `src/ui/features/orders/list/{OrdersToolbar,PendingOrdersTable,AllOrdersTable,OrderExpandedRow,OrderCard,BulkActionBar,BulkApproveResultModal,OrdersFooter}.tsx` | Create: presentational |
| `src/ui/features/orders/list/{useOrderListQuery,useOrderTabCounts,useBulkApprove,useSellerOptions}.ts` | Create |
| `src/ui/components/{Tabs,RowActionsMenu,Checkbox}.tsx` (+tests) | Create |
| `src/ui/features/orders/OrderListView.tsx` | Rewrite as container |
| `src/services/orderService.ts` | Modify: select, filters, optional status count, remove `listPendingWebOrders` if unused |
| `src/ui/features/orders/WebOrdersInbox.tsx` (+test) | Delete |
| `src/AdminApp.tsx`, `src/ui/layout/{NotificationBell.tsx,viewTitle.ts}` | Modify: redirect, bell → `/pedidos?tab=por-aprobar` |
| `src/config/constants.ts`, `public/locales/{es,en}/common.json` | Modify: "Por aprobar"/"Awaiting approval", `orders.list.*` keys |

## Testing Strategy

| Layer | What | How |
|---|---|---|
| Unit | all pure modules above (tab map, URL round-trip + invalid values, sanitizer with `,()%`, phone digits, availability grouping/inactive, waiting boundaries, action matrix per status×perms, bulk ordering/partial/abort) | vitest tables |
| Service | filters chain (channel/seller none/asc/items select), count orchestration | mocked supabase chain (`orderService.*.test.ts` pattern) |
| Integration | Tabs, RowActionsMenu (portal, Esc, keyboard), Checkbox; container: tab switch updates URL, single expand, bulk summary, legacy disabled tooltip | RTL |

**Migrated tests**: `OrderListView.web.test.tsx` rewritten (chips, web Pending actions, bandeja link → tab); `WebOrdersInbox.test.tsx` cases (WA002 in modal, reject reason) move to Por aprobar integration test; `NotificationBell.test.tsx` new path; `orderStatusTone.test.ts`, `StatusBadge.test.tsx`, `orderService.web.test.ts` label/select updates; i18n parity tests.

## Migration / Rollout

No migration required. Rollback = revert frontend commits.

## Open Questions

- [ ] "Ver en Despacho" vs direct `completeDelivery` for In Preparation (design picks navigation; Despacho owns delivery).
