# Proposal: Rediseño R2a — Pantalla Pedidos

## Intent

Pedidos (PDF pp. 3-4) is split between an 841-line list without Pending and a separate `/pedidos/web` inbox. Staff need one screen: status tabs, oldest-first approval queue, availability at a glance, bulk approve. No DB changes.

## Scope

### In Scope
- PageHeader (OPERACIÓN / Pedidos; Exportar + Nuevo pedido)
- 7 tabs, global counts via `countByStatus`; Por aprobar ASC (default), Todos DESC
- Sanitized shared search (folio/cliente/teléfono); filters Canal (Web=`origin='web' AND channel='tienda'`, WhatsApp=`channel='whatsapp'`), Fechas, Vendedor (+Sin asignar)
- Por aprobar + Todos tables; Disponibilidad mirrors `approve_web_order`
- Single expandable row; Pago "Contra entrega" (web) else "—"; Entrega = customer address
- "…" portal menu, existing actions only, next step first, destructive last
- Client-side sequential bulk approve (oldest first), per-order results + summary
- 25/page "Mostrando X–Y de N"; mobile cards, scroll tabs, menu sheet, sticky bulk bar
- `/pedidos/web` → `/pedidos` (Por aprobar); NotificationBell updated
- Single label "Por aprobar" for Pending (constants + i18n es/en)
- Legacy internal Pending: Aprobar disabled with reason; Cancel = multi-role check; approve/reject/bulk gated by `canApprove`
- Split OrderListView; primitives Tabs, RowActionsMenu, Checkbox

### Out of Scope / Deferred
- Editar cantidades → future WhatsApp bot project (conflicts D1.5/WA005)
- Asignar vendedor → `rediseno-r2b-asignar-vendedor`
- Payment/delivery columns; count RPC

## Capabilities

### New Capabilities
- `admin-orders-list`: unified Pedidos screen (tabs, ordering, search, filters, tables, expand, menu, bulk approve, pagination, mobile)

### Modified Capabilities
- `web-order-approval`: inbox → Por aprobar tab; bell routes to `/pedidos`; bulk approve; legacy Pending not approvable
- `ui-primitives`: Pending label "Por aprobar"; Tabs, RowActionsMenu, Checkbox
- `admin-shell-navigation`: `/pedidos/web` redirect + breadcrumb

## Approach

Exploration option 3 (R2a). Extend `getOrders` (`ascending`, `channel`, `sellerId|'none'`, items embed only for Por aprobar, customer address). Pure TDD helpers: `computeAvailability`, `formatWaiting`, `buildOrderSearch`, `bulkApprove`. Reuse `useWebOrderDecision`, `isWebPending`, `buildWhatsAppChatUrl`, R1 badges/tones.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src/ui/features/orders/OrderListView.tsx` | Modified | Container only |
| `src/ui/features/orders/components/` | New | Tables, expand row, bulk bar, cards |
| `src/ui/features/orders/WebOrdersInbox.tsx` | Removed | Replaced by tab |
| `src/services/orderService.ts` | Modified | Options, search, bulkApprove |
| `src/ui/components/` | New | Tabs, RowActionsMenu, Checkbox |
| `src/AdminApp.tsx`, `src/ui/layout/{viewTitle.ts,NotificationBell.tsx}` | Modified | Redirect/routing |
| constants, i18n es/en | Modified | Labels, keys |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Bulk partial failures (shared lots) | Med | Sequential ASC, per-order results |
| Label rename breaks tests | High | Update in same batch |
| Availability drifts from RPC | Med | Pure helper; server authoritative |
| Refactor regressions | Med | Strict TDD |

## Rollback Plan

Frontend-only: revert commits (restores `/pedidos/web`). No migrations.

## Dependencies

- R1 primitives/tokens (archived)

## Success Criteria

- [ ] Pending approvable individually and in bulk from `/pedidos`
- [ ] Correct tab counts and per-tab ordering
- [ ] Phone search works; special chars don't break query
- [ ] "Por aprobar" everywhere; i18n parity passes
- [ ] No migrations; tests green
