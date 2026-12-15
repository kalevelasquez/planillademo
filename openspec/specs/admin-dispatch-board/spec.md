# Admin Dispatch Board Specification

## Purpose

Despacho screen (`/despacho`): 3-column board (Por preparar / En preparación / Entregados) with an order side panel. Frontend-only (R3a); transitions use the existing `startPreparation` / `completeDelivery` / `cancelOrder` services.

## Requirements

### Requirement: Header and layout

The screen MUST show PageHeader (eyebrow OPERACIÓN, title Despacho, subtitle) and, on desktop, three columns: Por preparar (Approved, sub "Aprobados, esperando bodega", tone approved), En preparación (In Preparation, tone preparing) and Entregados (Delivered, tone ok). Each column header MUST show a counter. "Imprimir hoja de ruta" MUST NOT be present. Cancelled orders MUST NOT appear on the board.

#### Scenario: Three columns
- GIVEN orders in Approved, In Preparation, Delivered and Cancelled
- WHEN `/despacho` renders on desktop
- THEN three columns show only their own status and no Cancelled order is shown

#### Scenario: No route sheet
- GIVEN the header renders
- WHEN inspected
- THEN no "Imprimir hoja de ruta" action exists

### Requirement: Column data and counters

Each column MUST be queried independently and MUST show a real counter (exact `count` of the same filtered query that returns the rows, obtained in that same request; not the number of loaded rows). Por preparar and En preparación MUST sort by `created_at` per the order control; Entregados MUST contain only orders with `delivered_at` in the last 7 days when no date range (`desde`/`hasta`) is set, sorted by `delivered_at` desc, and its counter MUST count that window only; with a date range, the range replaces the 7-day window and the counter counts the range. The tenant MUST be isolated via existing RLS/tenant filter.

#### Scenario: Counter is real
- GIVEN 25 Approved orders and 10 loaded
- WHEN rendered
- THEN Por preparar counter shows 25

#### Scenario: Delivered window
- GIVEN deliveries 2 days ago and 10 days ago
- WHEN rendered
- THEN only the 2-day-old one is listed and the Entregados counter is 1

#### Scenario: Date range replaces the window
- GIVEN desde/hasta set
- WHEN rendered
- THEN Entregados lists deliveries whose order was created in range regardless of age, its counter counts the range and the subtitle reads "En el rango de fechas"

#### Scenario: Delivered order
- GIVEN three deliveries in the window
- WHEN rendered
- THEN the most recent `delivered_at` is first

### Requirement: Per-column load-more

Each column MUST initially show 10 cards and, when more remain, a "+N más" control (N = remaining) that loads the next page of that column without affecting others.

#### Scenario: Load more
- GIVEN 25 matching Approved orders
- WHEN rendered, then "+15 más" is clicked
- THEN 10 then up to 20 cards show and "+5 más" remains; other columns are unchanged

#### Scenario: No control when exhausted
- GIVEN 8 orders in a column
- WHEN rendered
- THEN 8 cards and no "+N más"

### Requirement: Order card

A card MUST show customer name (bold), folio with its last 4 characters bold (`shortFolio`), box count (sum of `order_items.quantity`) with product name(s) ("5 cajas · Aguacate Hass" / "2 productos · …" when multiple), short date, and "Despacha: <name>" (name bold) or "Sin despachador" (alert style) from `handled_by`. The card of the open order MUST have a highlighted border. Clicking the card MUST open its panel.

#### Scenario: Assigned dispatcher
- GIVEN an In Preparation order handled by "Claudia Guevara"
- WHEN rendered
- THEN the card shows "Despacha: Claudia Guevara"

#### Scenario: Unassigned
- GIVEN an Approved order with null `handled_by`
- WHEN rendered
- THEN the card shows "Sin despachador" in alert style

#### Scenario: Multiple products
- GIVEN an order with 2 distinct products
- WHEN rendered
- THEN the card shows "2 productos"

### Requirement: Card actions menu

The "…" menu MUST list next step first, destructive last: Approved: Empezar a preparar, Ver detalle, Ver PDF, Cancelar pedido; In Preparation: Confirmar entrega, Ver detalle, Ver PDF, Cancelar pedido; Delivered: Ver detalle, Ver PDF. Cancelar pedido MUST appear only for users with admin or supervisor in any role. Empezar a preparar and Confirmar entrega MUST be available to roles that can dispatch (`despacho.can_view`). Ver PDF MUST open the PDF preview modal. Empezar a preparar MUST set `handled_by` to the acting user (assignment is not required). Empezar a preparar, Confirmar entrega and Cancelar pedido MUST ask confirmation (ConfirmModal) before executing; dismissing the modal MUST NOT call the service. Cancelar pedido MUST only affect orders in Approved or In Preparation.

#### Scenario: Menu order Approved
- GIVEN an Approved order and an admin
- WHEN the menu opens
- THEN order is Empezar a preparar, Ver detalle, Ver PDF, Cancelar pedido

#### Scenario: Confirmar entrega first
- GIVEN an In Preparation order
- WHEN the menu opens
- THEN Confirmar entrega is first

#### Scenario: Cancel gated
- GIVEN a user whose roles are only despachador
- WHEN any menu opens
- THEN Cancelar pedido is absent

#### Scenario: Whoever starts handles
- GIVEN an Approved order with null `handled_by` and dispatcher D
- WHEN D confirms Empezar a preparar
- THEN status becomes In Preparation with `handled_by` = D and the board and counters refresh

#### Scenario: Confirm delivery
- GIVEN an In Preparation order
- WHEN Confirmar entrega is chosen and the modal confirmed
- THEN status becomes Delivered and the card moves to Entregados; if the modal is dismissed nothing changes

#### Scenario: Start dismissed
- GIVEN an Approved order
- WHEN Empezar a preparar is chosen and the modal is dismissed
- THEN no service is called and nothing changes

#### Scenario: Cancel on changed status
- GIVEN a cancel confirmed for an order that meanwhile left Approved/In Preparation (e.g. delivered by another user)
- WHEN the cancel runs
- THEN no change is applied, the "cambió de estado" toast is shown and the board refreshes

#### Scenario: Action failure
- GIVEN the service rejects
- WHEN the action runs
- THEN an error toast is shown, the card stays and the board stays usable

### Requirement: Side panel content

Opening an order MUST show a SidePanel with: status badge + "Recibido el <fecha, hora>", close button, customer name, folio (last 4 bold), line "Vendedor: <name> · Total: <amount> · Contra entrega" (fixed text, no payment data read); DIRECCIÓN EXACTA with the address and an "Abrir en mapa" link to Google Maps built from the address text (`mapsUrl`, opens in a new tab, `rel="noopener noreferrer"`); CONTACTO with name, phone, a WhatsApp action (`openWhatsApp`) and a Llamar `tel:` link (`telUrl`); NOTAS DEL PEDIDO when present; "Mercaderia a despachar" table (checkbox + photo, product, lote/calidad, cajas) with "X de N cargado"; DESPACHADOR read-only (name or "Sin despachador"). Missing address, phone or notes MUST degrade without errors (map link and contact actions hidden or disabled; notes block omitted).

#### Scenario: Maps link
- GIVEN an order with address "Col. Escalón, San Salvador"
- WHEN the panel renders
- THEN "Abrir en mapa" links to a Google Maps search URL-encoding that text

#### Scenario: Contact links
- GIVEN customer phone "7806-5536"
- WHEN the panel renders
- THEN WhatsApp opens via `openWhatsApp` and Llamar is a `tel:` link of the normalized number

#### Scenario: Missing data
- GIVEN no address, phone or notes
- WHEN the panel renders
- THEN no map link or contact buttons enabled, no notes block and no error

#### Scenario: Dispatcher read-only
- GIVEN any order and any role
- WHEN the panel renders
- THEN DESPACHADOR is plain text with no select or input

#### Scenario: Product without photo
- GIVEN a product with no `image_url`
- WHEN the goods table renders
- THEN a placeholder is shown instead of a broken image

### Requirement: Loaded checkboxes are a local aid

The "cargado" checkboxes MUST be local component state only: never persisted, never sent to the server, never blocking Empezar a preparar or Confirmar entrega, and reset when the panel closes or another order opens. The counter MUST read "X de N cargado".

#### Scenario: Toggle updates counter
- GIVEN 2 items and none checked
- WHEN one is checked
- THEN "1 de 2 cargado" is shown

#### Scenario: Never blocks
- GIVEN 0 of 2 checked
- WHEN Confirmar entrega is confirmed
- THEN the delivery proceeds

#### Scenario: Not persisted
- GIVEN an item checked
- WHEN the panel is closed and reopened
- THEN all items are unchecked and no network write happened

### Requirement: Panel footer actions

For Approved the panel footer MUST show primary "Empezar a preparar" (ConfirmModal); for In Preparation primary "Confirmar entrega" (ConfirmModal); for Delivered no primary action. A secondary "…" menu MUST mirror the card menu (same gating). While an action runs the primary button MUST be disabled, and after a successful action it MUST stay disabled until the board has refreshed. After success the panel MUST reflect the new status (or close when the order leaves the board).

#### Scenario: Approved footer
- GIVEN an Approved order panel
- WHEN rendered
- THEN primary is "Empezar a preparar"

#### Scenario: In Preparation footer
- GIVEN an In Preparation order panel
- WHEN rendered
- THEN primary is "Confirmar entrega" and it opens a confirm modal

#### Scenario: Delivered
- GIVEN a Delivered order panel
- WHEN rendered
- THEN no primary action is shown

#### Scenario: Double click
- GIVEN an action in flight
- WHEN the primary is clicked again
- THEN no second request is sent

#### Scenario: Disabled until refreshed
- GIVEN an action just succeeded and the board refetch is pending
- WHEN the panel renders
- THEN the primary action stays disabled until the refresh completes

### Requirement: Search, filters and order

The screen MUST provide: a search box matching customer name and folio (input sanitized via `sanitizeSearchTerm`; commas, parentheses and quotes never break the query); Despachador filter with "Todos", "Sin despachador" (null `handled_by`) and each active user with role despachador, admin or supervisor (from `user_profiles`, NOT the `dispatchers` table); date range (desde/hasta); and an order control "Más antiguos primero" / "Más recientes primero" (default oldest first). Filters MUST apply to all columns and their counters. Pagination is per column (see load-more); with a date range set, the range replaces the Entregados 7-day window (Entregados subtitle reads "En el rango de fechas"). Typing in search MUST NOT add browser history entries (replace), and filter changes made during the search debounce MUST NOT be lost.

#### Scenario: Search by folio
- GIVEN orders "PED-…-0025" and "PED-…-0026"
- WHEN searching "0025"
- THEN only the first remains in every column

#### Scenario: Special characters
- GIVEN the input `a,b)(`
- WHEN searching
- THEN no query error occurs

#### Scenario: Sin despachador
- GIVEN Despachador = Sin despachador
- WHEN applied
- THEN only orders with null `handled_by` appear and counters match

#### Scenario: Dispatcher options source
- GIVEN active admin, supervisor, despachador and vendedor users plus a `dispatchers` contact
- WHEN the filter opens
- THEN options are the admin, supervisor and despachador users only

#### Scenario: Order flip
- GIVEN Más recientes primero
- WHEN applied
- THEN Por preparar and En preparación list newest first

#### Scenario: Date range
- GIVEN desde/hasta set
- WHEN applied
- THEN only orders in range show and counters reflect it

#### Scenario: Search does not pollute history
- GIVEN the user types in the search box
- WHEN the debounce fires
- THEN `q` is written with history replace (no new entry)

#### Scenario: Concurrent filter during debounce
- GIVEN text typed in search and, within the debounce window, another filter changed
- WHEN the debounce fires
- THEN both `q` and the other filter are present in the URL

### Requirement: URL parameters

Board state MUST be mirrored in the URL: `q`, `despachador` (`none` or user id), `desde`, `hasta`, `orden` (`antiguos`|`recientes`; default `antiguos` omitted) and `pedido` (open order id). Defaults MUST be omitted from the URL. Loading a URL MUST restore the state; invalid values MUST fall back to defaults. Opening a panel MUST set `pedido`; closing it MUST remove it using history replace (no new history entry). If the `pedido` order is not found or not accessible the panel MUST NOT open, an info toast MUST be shown and `pedido` MUST be removed from the URL with history replace. An existing, accessible order that is not on the board (e.g. Cancelled, Pending) MUST open read-only with no workflow actions.

#### Scenario: Restore filters
- GIVEN `/despacho?q=Maria&orden=recientes`
- WHEN it loads
- THEN the search is "Maria" and order is newest first

#### Scenario: Deep link opens panel
- GIVEN `/despacho?pedido=<id>` for an In Preparation order
- WHEN it loads
- THEN the panel opens for that order even if its card is beyond the first 10

#### Scenario: Unknown pedido
- GIVEN `?pedido=<unknown>`
- WHEN it loads
- THEN no panel opens, an info toast is shown, `pedido` is removed from the URL (replace) and the board renders normally

#### Scenario: Cancelled deep link
- GIVEN `?pedido=<id>` for an existing Cancelled (or Pending) order not on the board
- WHEN it loads
- THEN the panel opens read-only without footer workflow actions

#### Scenario: Invalid param
- GIVEN `?orden=zzz`
- WHEN it loads
- THEN default order applies

#### Scenario: Close clears param
- GIVEN a panel open
- WHEN it is closed
- THEN `pedido` is removed (history replace) and other params stay

### Requirement: Loading, empty and error states

Columns MUST show Skeleton while loading, a localized empty message when there are no orders (distinguishing "no results for filters" from "nothing here"), and on query failure a Banner with retry for that column without blanking the others.

#### Scenario: Loading
- GIVEN requests pending
- WHEN rendered
- THEN each column shows skeletons

#### Scenario: Empty column
- GIVEN no Delivered orders in the window
- WHEN rendered
- THEN Entregados shows its empty message with counter 0

#### Scenario: Column error
- GIVEN the En preparación query fails
- WHEN rendered
- THEN that column shows an error with retry and the other columns render

### Requirement: Realtime

The board MUST subscribe to order cancellations (UPDATE with `status=Cancelled`) and, on event, show a toast, refresh columns and nav badges, and close the open panel if it is that order. Live refresh for other status changes is out of scope (R3b).

#### Scenario: Cancellation toast
- GIVEN an order visible and another user cancels it
- WHEN the event arrives
- THEN a toast is shown and the card disappears

#### Scenario: Open panel cancelled
- GIVEN its panel is open and the order is cancelled
- WHEN the event arrives
- THEN the panel closes and `pedido` is removed

### Requirement: Mobile layout

On mobile the board MUST render `Tabs` (one per status, with counts) showing one column at a time, and the panel MUST open full screen. The card menu MUST open as a bottom sheet.

#### Scenario: Tabs per status
- GIVEN a mobile viewport
- WHEN rendered
- THEN three tabs with counts show one column at a time

#### Scenario: Fullscreen panel
- GIVEN a mobile viewport
- WHEN a card is tapped
- THEN the panel covers the screen and is closable

### Requirement: Access control

The screen MUST require `canView('despacho')` as today. Cancelar MUST be limited to admin/supervisor in any role. Frontend gating does not replace RLS.

#### Scenario: No permission
- GIVEN a user without `despacho` view
- WHEN navigating to `/despacho`
- THEN behavior is as before this change (no board data shown)

#### Scenario: Despachador role
- GIVEN a despachador user
- WHEN the board renders
- THEN start and confirm actions are available and cancel is not

### Requirement: Status tone consistency

Column headers, counters and the panel status badge MUST use the single status-tone source (`getOrderStatusTone`): Approved -> approved, In Preparation -> preparing, Delivered -> ok.

#### Scenario: Same tone as StatusBadge
- GIVEN a status rendered by StatusBadge and by the board
- WHEN both resolve colors
- THEN they use the same tone/token pair

### Requirement: i18n

All board strings MUST come from `dispatch.*` keys with `es` and `en` entries; no new `[EN]` placeholders MAY be introduced.

#### Scenario: Locale parity
- GIVEN all new `dispatch.*` keys
- WHEN checked against es and en
- THEN none is missing and none starts with `[EN]`

#### Scenario: English
- GIVEN language `en`
- WHEN the board renders
- THEN labels are in English
