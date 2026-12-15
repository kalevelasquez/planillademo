# Admin Orders List Specification

## Purpose

Unified Pedidos screen (`/pedidos`): status tabs, approval queue, availability, search, filters, bulk approve. Frontend-only; server RPCs stay authoritative.

## Requirements

### Requirement: Header and status tabs

The screen MUST show PageHeader (eyebrow OPERACIÓN, title Pedidos, actions Exportar and Nuevo pedido) and 7 tabs: Por aprobar, Borrador, Aprobado, En preparación, Entregado, Cancelado, Todos, each with a tenant-global count (`countByStatus` per status plus total) unaffected by search/filters. Counts MUST refresh after any action. Por aprobar MUST be the default tab.

#### Scenario: Counts are global
- GIVEN 5 Pending orders and an active search matching 1
- WHEN the screen renders
- THEN Por aprobar shows 5

#### Scenario: Default tab
- GIVEN the user opens `/pedidos`
- WHEN it loads
- THEN Por aprobar is active

#### Scenario: Count refresh
- GIVEN an order is approved
- WHEN the action completes
- THEN Por aprobar decreases and Aprobado increases

### Requirement: Ordering and pagination

Por aprobar MUST list `created_at` ascending (oldest first); every other tab, including Todos, descending. Pages MUST hold 25 rows with "Mostrando X–Y de N".

#### Scenario: Per-tab order
- GIVEN orders created at t1 < t2
- WHEN viewing Por aprobar, then Todos
- THEN t1 is first, then t2 is first

#### Scenario: Range label
- GIVEN 60 matching orders on page 2
- WHEN rendered
- THEN "Mostrando 26–50 de 60"

### Requirement: Search

One search box MUST match folio, customer name and phone (digits-normalized). Input MUST be sanitized so commas, parentheses and quotes never break the query.

#### Scenario: Phone match
- GIVEN customer phone "7777-1234"
- WHEN searching "77771234"
- THEN that customer's orders are listed

#### Scenario: Special characters
- GIVEN the input `a,b)(`
- WHEN searching
- THEN no query error occurs

### Requirement: Filters

Canal (Web = `origin='web' AND channel='tienda'`; WhatsApp = `channel='whatsapp'`), date range and Vendedor (each seller plus "Sin asignar" = null seller) MUST combine with the active tab and search.

#### Scenario: Web excludes internal
- GIVEN internal orders (`channel='tienda'`, origin interno)
- WHEN Canal = Web
- THEN they are excluded

#### Scenario: Sin asignar
- GIVEN Vendedor = Sin asignar
- WHEN applied
- THEN only orders with null seller appear

### Requirement: Availability

In Por aprobar each order MUST show Disponibilidad: items grouped by `product_id`, summing quantities; a product is short if summed qty > `available_quantity` or its status is not `active`. Label "Todo disponible" or "Falta N producto(s)" (N = short products). Items MUST NOT be loaded in other tabs.

#### Scenario: Shared lot summed
- GIVEN two lines of product P qty 6+6 and stock 10
- WHEN computed
- THEN P is short, "Falta 1 producto"

#### Scenario: Inactive product
- GIVEN stock suficiente but product status `inactive`
- WHEN computed
- THEN short

#### Scenario: All available
- GIVEN every grouped sum <= stock and all active
- WHEN computed
- THEN "Todo disponible"

### Requirement: Row columns and waiting time

Rows MUST show Cliente, Canal chip, Vendedor ("Sin asignar" if null), Esperando (elapsed since `created_at`, flagged alert when >= 1 day), Pago ("Contra entrega" for web orders, "—" otherwise) and Entrega (customer address, "—" if none). No new columns are added to storage.

#### Scenario: Overdue waiting
- GIVEN an order created 26 hours ago
- WHEN rendered
- THEN Esperando shows alert styling

#### Scenario: Payment by origin
- GIVEN a web order and an internal order
- WHEN rendered
- THEN Pago shows "Contra entrega" and "—"

### Requirement: Expandable row

At most one row MUST be expanded; expanding another collapses the first. The expansion MUST show items (name, caliber, quality, lot, qty), notes and the customer address.

#### Scenario: Single expansion
- GIVEN row A expanded
- WHEN row B is expanded
- THEN A collapses

### Requirement: Row actions menu

The "…" menu MUST list only actions supported today, next step first, destructive last: Pending (canApprove): Aprobar, Asignar vendedor, Ver detalle, Escribir por WhatsApp, Rechazar; Draft: Finalizar, Ver PDF, Duplicar, Eliminar; Approved: Enviar a preparación, Asignar vendedor, Enviar por WhatsApp, Ver PDF, Duplicar, Cancelar; In Preparation: Ver en Despacho (navigates to `/despacho?pedido=<id>` so the Despacho panel opens for that order; delivery is owned by Despacho), Asignar vendedor, Ver PDF, Enviar por WhatsApp, Cancelar; Delivered: Ver PDF, Enviar por WhatsApp, Duplicar; Cancelled: Ver PDF, Duplicar. "Editar cantidades" MUST NOT appear. "Asignar vendedor" MUST appear only for Pending, Approved and In Preparation and only with `canApprove`. Aprobar/Rechazar MUST be hidden without `canApprove`. Cancelar MUST use the multi-role check (admin or supervisor in any role). Legacy internal Pending (`origin='interno'`) MUST show Aprobar disabled with an explanation, while Asignar vendedor stays enabled.

#### Scenario: Pending menu order
- GIVEN a web Pending order and canApprove
- WHEN the menu opens
- THEN Aprobar is first, Asignar vendedor second and Rechazar last

#### Scenario: Legacy Pending
- GIVEN an internal Pending order and canApprove
- WHEN the menu opens
- THEN Aprobar is disabled with a reason and Asignar vendedor is enabled

#### Scenario: Multi-role cancel
- GIVEN a user whose roles array includes supervisor but primary role is vendedor
- WHEN an Approved order's menu opens
- THEN Cancelar is shown

#### Scenario: No approve permission
- GIVEN canApprove is false
- WHEN a Pending or Approved menu opens
- THEN Aprobar, Rechazar and Asignar vendedor are absent

#### Scenario: Status gating
- GIVEN canApprove and Draft, Delivered and Cancelled orders
- WHEN their menus open
- THEN Asignar vendedor is absent

#### Scenario: Ver en Despacho deep link
- GIVEN an In Preparation order with id `abc` and a user who can dispatch
- WHEN "Ver en Despacho" is chosen
- THEN navigation goes to `/despacho?pedido=abc`

### Requirement: Bulk approve

With canApprove, Por aprobar rows MUST be selectable and a bar MUST show the selection count and "Aprobar seleccionados". Approval MUST run client-side, sequentially, oldest first, one RPC per order, reporting per-order result and a summary (approved N, failed M with reason). A failure MUST NOT stop the rest; the server decides stock. Selected legacy internal Pending MUST be excluded and reported as not approvable. Afterwards list and counts refresh.

#### Scenario: Partial success
- GIVEN 3 selected, the 2nd lacks stock
- WHEN approving
- THEN 1st and 3rd are approved, 2nd failed with reason, summary "2 aprobados, 1 fallido"

#### Scenario: Oldest first
- GIVEN selection made in arbitrary order
- WHEN approving
- THEN RPC calls run in ascending `created_at`

#### Scenario: Legacy excluded
- GIVEN a selected internal Pending
- WHEN approving
- THEN no RPC call is made for it and it is reported

#### Scenario: Hidden without permission
- GIVEN canApprove is false
- WHEN Por aprobar renders
- THEN no checkboxes or bulk bar

### Requirement: Mobile layout

On mobile, tabs MUST scroll horizontally, rows render as cards with inline expansion, the menu opens as a bottom sheet and the bulk bar is sticky above the bottom nav.

#### Scenario: Mobile render
- GIVEN a mobile viewport
- WHEN Por aprobar renders
- THEN cards, scrollable tabs and a sticky bulk bar on selection are shown

### Requirement: Labels and i18n

Pending MUST be labelled "Por aprobar" (es) and "To approve" (en) in tabs, badges and filters, with all new strings in es and en.

#### Scenario: Locale parity
- GIVEN all new keys
- WHEN checked against es and en
- THEN none is missing

### Requirement: Bulk assign seller

With `canApprove`, rows in Por aprobar, Aprobado and En preparación MUST be selectable and the bulk bar MUST show the count and "Asignar vendedor", opening the assign modal (see `order-seller-assignment`). Results MUST be reported per order without stopping on failures; afterwards list, counts and selection MUST refresh.

#### Scenario: Bar action
- GIVEN canApprove and 2 selected Approved rows
- WHEN the bar renders
- THEN "Asignar vendedor" is shown with count 2

#### Scenario: Partial result
- GIVEN 3 selected, one no longer assignable
- WHEN confirmed
- THEN 2 are reassigned, 1 is reported failed with reason, counts refresh

#### Scenario: Hidden without permission
- GIVEN canApprove is false
- WHEN the tabs render
- THEN no checkboxes or Asignar vendedor action
