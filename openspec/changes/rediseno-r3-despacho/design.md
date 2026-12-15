# Design: Rediseño R3a — Despacho (tablero + panel)

## Technical Approach

`/despacho` becomes a 3-column board driven by **URL state** (same pattern as R2a `orderListParams`). `DispatcherDashboard.tsx` is a thin container; presentation lives in `src/ui/features/dispatch/{board,panel}/`. All rules (URL parse, column queries, folio/boxes/summary formatting, maps/tel URLs, action matrix, dispatcher candidates) are **pure modules tested first**. One service call loads the 3 columns (rows + filtered count each) with the panel's data embedded, so opening a card never fetches. Writes reuse `startPreparation`/`completeDelivery`/`cancelOrder`. No migrations.

## Architecture Decisions

| Decision | Choice | Rejected | Rationale |
|---|---|---|---|
| State source | `useSearchParams` → pure `parseDispatchParams` (`q, despachador, desde, hasta, orden, pedido, tab`) | local state (today) | Deep link `?pedido=`, back button, R2a parity |
| Board fetch | `orderService.getDispatchColumns(tenantId, q, queries[])`: resolves search **once** (`resolveSearchFilter`, sanitized), then `Promise.all` of 3 column queries `select(DISPATCH_SELECT, {count:'exact'}).range(0, limit-1)` | 3 independent hooks (3× customer pre-query); `countByStatus` ×3 + page queries (6 requests) | 1+3 requests, one `fetchedAt`, consistent snapshot |
| Column counter | `count` of that column's filtered query | global `countByStatus` | "+N más" needs the filtered total; global counts stay in sidebar badge |
| Load more | per-column `limit` (10, +10) in hook state `{ filterKey, limits }`, reset derived when `filterKey` changes; refetch uses `range(0, limit-1)` | append pages + dedupe | Refetch after actions keeps expanded cards; no dedupe bugs |
| Panel data | embedded in `DISPATCH_SELECT`: customers (address, dept, muni, contact, phone), creator, dispatcher, `notes, total_amount, delivered_at, handled_by`, `order_items(id, quantity, products(id, name, caliber, quality, shipment_number, image_url))` | `getOrderItems` on open (N+1) | ≤10 rows/column; card summary needs items anyway |
| Date range vs Entregados | `desde/hasta` (created_at) apply to **all** columns. Entregados uses `delivered_at >= now-7d` **only when no date range is set**; with a range, the range replaces the window (subtitle switches "Últimas entregas (7 días)" → "En el rango de fechas") | intersect range ∩ window | Intersection hides any order created in range but delivered >7d ago: the range becomes useless for history |
| Ordering | `orden` (`antiguos` default, `recientes`) → `created_at` asc/desc for Por preparar / En preparación. Entregados fixed `delivered_at desc` | same order everywhere | PDF + user decision |
| Despachador filter | `handledBy` added to `OrderFilters`/`applyOrderFilters` (`'none'` → `.is(null)`). Options: `useDispatcherOptions` = `userService.getUsers` filtered by pure `isDispatcherCandidate` (active ∧ roles ∩ {despachador, admin, supervisor}) | `dispatchers` table | `handled_by` → `user_profiles` |
| Selected order | `useDispatchSelectedOrder(pedido, columns)`: found in columns → use; else `orderService.getDispatchOrder(id, tenantId)`; not found → toast + remove `pedido` (in `.then`) | always fetch | Instant open; deep link + realtime fallback share one path |
| Actions | pure `getDispatchActions(order, {canDispatch, canCancel})` → Approved: startPreparation, viewDetail, viewPdf ‖ cancel; In Preparation: confirmDelivery, viewDetail, viewPdf ‖ cancel; Delivered: viewDetail, viewPdf; other: viewPdf. Panel primary = first `tone:'primary'`; panel "…" = rest minus viewDetail | reuse `getOrderRowActions` | Different domain verbs; same `RowAction` shape |
| Gating | start/confirm: `useOrderApproval().canDispatch` (`despacho.can_view`, as R2a). Cancel: roles admin∣supervisor via new pure `getUserRoles(profile)` (`utils/permissionUtils.ts`) | `has_permission` | RLS is role-based; R3b moves to RPC |
| Stale write | `startPreparation`/`completeDelivery` add `.select('id')`; 0 rows → throw `DispatchStaleError` → toast "cambió de estado" + refetch | silent no-op (today) | Detection only, no DB guard (R3b) |
| "Cargado" | `Set<itemId>` state inside `DispatchPanel` rendered with `key={order.id}` | store/URL | Resets on close/switch by remount; never blocks |
| Badges after writes | `navBadgesStore` remembers last params; new `refetch()` | call `refresh` with guessed perms | `refresh({canPedidos:false})` would wipe Pedidos badge |
| `useDispatchActions` | slim to `{isProcessingId, handleStartPreparation, handleCompleteDelivery, handleCancelOrder}` returning `Promise<boolean>`, no list state; delete `fetchOrdersForDispatch` | delete hook | `OrderDetailView` uses it |

## Component Tree

```
DispatcherDashboard (container: URL, hooks, confirm, realtime, PDF)
├─ PageHeader (eyebrow OPERACIÓN)
├─ DispatchToolbar        search (debounce ref), Despachador, Fechas, Orden
├─ Tabs (<lg only, counts) 
├─ DispatchBoard → DispatchColumn ×3 → DispatchCard (+ RowActionsMenu) / LoadMoreButton / Skeleton
├─ SidePanel → DispatchPanel (header, address, contact, notes, GoodsTable+Checkbox, dispatcher RO, footer)
├─ ConfirmModal · PDFPreviewModal
```

## Data Flow

```
URL ─parseDispatchParams─▶ params ─buildColumnQueries(params, limits, now)─▶ queries
                                              │
useDispatchBoard (seq guard) ─▶ getDispatchColumns ─▶ {col: {data,count}}
      ▲ refetch                                   │
      │                    useDispatchSelectedOrder(pedido) ─▶ panel order
action ─ConfirmModal─▶ useDispatchActions ─▶ service ─▶ toast ─▶ board.refetch + navBadges.refetch
realtime UPDATE status=Cancelled ─▶ toast(folio) ─▶ board.refetch + navBadges.refetch
```

Deep link sequence: `/despacho?pedido=X` → board loads → X not in columns → `getDispatchOrder(X)` → panel opens (Cancelled/Pending: read-only, no actions) | null → toast `dispatch.panel.notFound`, `setSearchParams` without `pedido` (replace).

Realtime: one channel `dispatch-updates` per `tenantId` (deps: tenantId only); handler reads refs (`refetchRef`, `tRef`). Cancelled orders leave the board naturally (no Cancelled query). Cancel from panel closes it.

## Interfaces

```ts
type DispatchColumnId = 'por-preparar' | 'en-preparacion' | 'entregados';
interface DispatchParams { q; despachador: '' | 'none' | string; desde; hasta; orden: 'antiguos'|'recientes'; pedido; tab: DispatchColumnId }
buildColumnQueries(p, limits, now): DispatchColumnQuery[] // {column,status,filters,orderBy,ascending,deliveredSince?,limit}
shortFolio(n): { prefix: string; tail: string }   // last '-' segment, else last 4
goodsSummary(items): {kind:'boxes'; boxes; name} | {kind:'products'; count; names: string[]} | {kind:'empty'}
mapsUrl(customer): string | null   // google.com/maps/search/?api=1&query=encodeURIComponent(address, muni, dept)
telUrl(phone): string | null       // tel:+503XXXXXXXX ; WhatsApp = buildWhatsAppChatUrl
```

## SidePanel primitive (`src/ui/components/SidePanel.tsx`)

Props: `isOpen, onClose, title (aria-labelledby), children, footer?`. Portal to `document.body` (inherits `html.theme-panel` tokens). `role="dialog" aria-modal="true"`; overlay click closes; Esc via container `onKeyDown`, ignored if `defaultPrevented`; Tab/Shift+Tab trap; initial focus on close button; restores focus to opener; body scroll lock. Layout: `fixed inset-y-0 right-0 w-full md:w-[36rem] z-[60]` (literal; never `max-w-md`). Layering: `RowActionsMenu` gets `elevated` prop (`z-[70]`/backdrop `z-[65]`) and `preventDefault` on Escape; `PDFPreviewModal` → `z-[100]`; ConfirmModal (z-1000), Toast (z-200) already above.

## Mobile

`<lg`: `Tabs` (3, counts) bound to `tab`; inactive columns `hidden lg:flex`. Panel fullscreen `<md`. Container `pb-24` for bottom nav. Tone classes literal from `STATUS_TONE_CLASSES`.

## i18n

`dispatch.board.*`, `dispatch.filters.*`, `dispatch.card.*`, `dispatch.panel.*`, `dispatch.actions.*`, `dispatch.realtime.cancelled`, `dispatch.errors.*` in `public/locales/{es,en}/common.json`, real EN (ratchet). Reuse `dispatch.unassigned`, `filter_all_dispatchers`. Old keys kept (OrderDetailView).

## File Changes

| File | Action |
|---|---|
| `src/ui/features/dispatch/DispatcherDashboard.characterization.test.tsx` | Create FIRST, then migrate |
| `dispatch/{dispatchParams,dispatchColumns,dispatchFormat,dispatchActions,dispatcherCandidates}.ts` (+tests) | Create: pure |
| `dispatch/{useDispatchBoard,useDispatchSelectedOrder,useDispatcherOptions}.ts` (+tests) | Create |
| `dispatch/board/{DispatchToolbar,DispatchBoard,DispatchColumn,DispatchCard}.tsx`, `dispatch/panel/{DispatchPanel,DispatchGoodsTable}.tsx` (+tests) | Create |
| `dispatch/DispatcherDashboard.tsx` | Rewrite as container |
| `dispatch/useDispatchActions.ts` | Slim, return boolean |
| `src/services/orderService.ts` | `DISPATCH_SELECT`, `getDispatchColumns`, `getDispatchOrder`, stale detection, `delivered_at`/`image_url` types; delete `fetchOrdersForDispatch` |
| `src/services/orderSearch.ts` | `handledBy` filter |
| `src/utils/permissionUtils.ts` | `getUserRoles` |
| `src/ui/components/SidePanel.tsx` (+test), `RowActionsMenu.tsx`, `orders/PDFPreviewModal.tsx` | Create / `elevated`+Esc / z-index |
| `src/store/navBadgesStore.ts`, `src/hooks/useNavBadges.ts` (+tests) | Approved+In Preparation, `refetch()` |
| `src/ui/features/orders/OrderListView.tsx` (+web test) | `viewDispatch` → `/despacho?pedido=${id}` |
| `public/locales/{es,en}/common.json`, `dispatch/dispatchI18n.test.ts` | Keys + parity |

## Testing Strategy (Strict TDD)

| Layer | What | How |
|---|---|---|
| Characterization (Batch 1, green on OLD code) | start→ConfirmModal→`startPreparation(id, profile.id)`; confirm→`completeDelivery`; cancel only admin/supervisor on Approved/InPrep → `cancelOrder`; channel `dispatch-updates` filter `status=eq.Cancelled`, toast with folio + refetch, `removeChannel` on unmount; search/date reach service; PDF → `handleViewOrder` | RTL, mocks at `orderService`/`supabase.channel` boundary so assertions survive the rewrite; table-only cases (column sort, 20/page, expand row, status chips, folio→`/despacho/:id`) documented as intentionally dropped |
| Unit | params round-trip/invalid, column queries (window vs range, order), shortFolio, goodsSummary, URLs, action matrix × perms, candidates, getUserRoles | vitest tables |
| Service | select/count/range, search resolved once, handledBy none/id, delivered window, stale 0-row | mocked supabase chain |
| Hooks | seq guard, derived limit reset, selected-order fallback/not-found | renderHook |
| Integration | SidePanel a11y (Esc, trap, restore, overlay, menu-Esc doesn't close); board: load more, deep link, mobile tabs, refetch after action, realtime toast | RTL |

## Migration / Rollout

No migration required. Rollback = revert R3a commits.

## Open Questions

None blocking. Note: unit of `order_items.quantity` assumed "cajas" (PDF).
