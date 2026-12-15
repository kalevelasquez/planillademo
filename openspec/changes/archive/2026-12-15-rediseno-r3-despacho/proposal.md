# Proposal: Rediseño R3a — Despacho (tablero + panel)

## Intent

Despacho (PDF pp. 04-05) is a 758-line pre-redesign table. Warehouse staff need a 3-column board (Por preparar / En preparación / Entregados) with an order side panel (address, contact, goods). Frontend only, no migrations.

## Scope

### In Scope
- Header OPERACIÓN / Despacho; search (cliente/folio), Despachador filter (todos / Sin despachador / user), date range, order "Más antiguos/recientes primero"
- Columns with real counts; 10 per column + "+N más" load-more; Entregados = last 7 days by `delivered_at` desc (count = window)
- Card: cliente, folio last 4 bold, cajas/productos, short date, "Despacha: X" / "Sin despachador"; "…" menu: next step first (Empezar a preparar | Confirmar entrega), Ver detalle, Ver PDF, Cancelar (admin/supervisor only, last)
- Side panel: status + received, vendedor, total, fixed "contra entrega"; address + Google Maps link; contact + WhatsApp + Llamar (`tel:`); notes; goods table (foto, lote/calidad, cajas) with local "cargado" checkboxes (non-persisted, never blocking); Despachador **read-only**; primary Empezar a preparar / Confirmar entrega with ConfirmModal
- URL params: `q`, `despachador`, `desde`, `hasta`, `orden`, `pedido` (opens panel)
- R2a "Ver en Despacho" → `/despacho?pedido=<id>`
- Sidebar badge = Approved + In Preparation
- Realtime cancel toast kept; cancelled orders leave the board
- Mobile: Tabs per status + fullscreen panel

### Out of Scope
- R3b: RPC `assign_order_dispatcher` (has_permission + lock + self-verifying migration), editable Despachador select, `startPreparation` COALESCE, state guards
- Imprimir hoja de ruta; persisted "cargado"; payment column; drag & drop; recurring orders, WhatsApp bot, editing quantities

## Capabilities

### New Capabilities
- `admin-dispatch-board`: board, columns, cards, panel, filters/URL, actions, mobile, realtime

### Modified Capabilities
- `admin-shell-navigation`: Despacho badge = Approved + In Preparation
- `admin-orders-list`: Ver en Despacho → `/despacho?pedido=<id>`
- `ui-primitives`: new SidePanel (overlay, Esc, focus); DispatcherDashboard consistency scenario → board

## Approach

Exploration approach 2 (R3a). Pure TDD helpers (`shortFolio`, `boxCount`, `mapsUrl`, `telUrl`, column query params). `fetchDispatchColumn(status, opts)` + `countByStatus`; `useDispatchBoard` per column. Reuse `orderStatusTone`, `RowActionsMenu`, `Tabs`, `Badge`, `Checkbox`, `ConfirmModal`, `useOrderActions`/`PDFPreviewModal`, `openWhatsApp`, `phoneUtils`, existing `startPreparation`/`completeDelivery`/`cancelOrder`. Dispatcher options = active users with role despachador/admin/supervisor (`user_profiles`, NOT `dispatchers`).

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src/ui/features/dispatch/DispatcherDashboard.tsx` | Modified | Container only |
| `src/ui/features/dispatch/{board,panel}/` | New | Column, card, panel, helpers, hooks |
| `src/ui/features/dispatch/useDispatchActions.ts` | Modified | Per-column data |
| `src/services/orderService.ts` | Modified | Column query, `handled_by` filter |
| `src/ui/components/SidePanel.tsx` | New | Primitive |
| `src/store/navBadgesStore.ts`, `useNavBadges.ts` | Modified | Badge sum + tests |
| `src/ui/features/orders/OrderListView.tsx` | Modified | Deep link |
| `public/locales/{es,en}/translation.json` | Modified | `dispatch.*` keys |

DB/RLS: none. Multi-tenant via existing RLS (roles).

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| No tests on DispatcherDashboard | High | Characterization tests first (Batch 1) |
| Direct UPDATEs lack state guards (`cancelOrder`), overwrite `handled_by` | Med | Unchanged in R3a; fix in R3b |
| RLS is role-based, not `has_permission` | Med | Frontend gates; R3b RPC |
| Badge change breaks tests | High | Same batch |
| Column volume | Med | Limit + counts |

## Rollback Plan

Revert R3a commits; no migrations, old dashboard returns.

## Batches

1. Characterization tests + helpers + service/hook
2. SidePanel + board/columns/cards + filters/URL
3. Panel + actions + realtime + mobile tabs
4. Badge, deep link, i18n, cleanup

## Success Criteria

- [ ] 3 columns, correct counts, load-more, filters persist in URL
- [ ] `/despacho?pedido=<id>` opens panel
- [ ] Start/Confirm/Cancel work with role gating
- [ ] Badge = Approved + In Preparation
- [ ] No migrations; vitest + tsc green; en ratchet passes
