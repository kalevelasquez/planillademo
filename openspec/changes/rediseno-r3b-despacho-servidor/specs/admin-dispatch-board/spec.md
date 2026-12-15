# Delta for Admin Dispatch Board

## MODIFIED Requirements

### Requirement: Card actions menu

The "…" menu MUST list next step first, destructive last: Approved: Empezar a preparar, Ver detalle, Ver PDF, Cancelar pedido; In Preparation: Confirmar entrega, Ver detalle, Ver PDF, Cancelar pedido; Delivered: Ver detalle, Ver PDF. Cancelar pedido MUST appear only for users with `despacho.delete`. Empezar a preparar and Confirmar entrega MUST be available only to users with `despacho.edit`. Ver PDF MUST open the PDF preview modal. Empezar a preparar MUST preserve an already assigned `handled_by` and otherwise set it to the acting user (assignment is not required). Empezar a preparar, Confirmar entrega and Cancelar pedido MUST ask confirmation (ConfirmModal) before executing; dismissing the modal MUST NOT call the service. Cancelar pedido MUST only affect orders in Approved or In Preparation. Transitions MUST run through the server RPCs (see `order-dispatch-transitions`). When the server reports the order changed state, the UI MUST show the neutral stale toast (`dispatch.errors.stale`: "Este pedido cambió mientras lo veías. Actualizamos los datos.") and the board MUST be refetched (awaited) before the action is considered finished. The Empezar a preparar confirmation copy MUST NOT claim that the acting user becomes the dispatcher when an order already has one (it states the user is assigned only if there is no dispatcher).
(Previously: cancel gated by admin/supervisor role name; start/confirm gated by `despacho.can_view`; start always set `handled_by` to the actor; stale refresh not awaited)

#### Scenario: Menu order Approved
- GIVEN an Approved order and an admin
- WHEN the menu opens
- THEN order is Empezar a preparar, Ver detalle, Ver PDF, Cancelar pedido

#### Scenario: Confirmar entrega first
- GIVEN an In Preparation order
- WHEN the menu opens
- THEN Confirmar entrega is first

#### Scenario: Cancel gated
- GIVEN a user without `despacho.delete`
- WHEN any menu opens
- THEN Cancelar pedido is absent

#### Scenario: View-only user
- GIVEN a user with `despacho.view` but without `despacho.edit`
- WHEN any menu opens
- THEN Empezar a preparar and Confirmar entrega are absent

#### Scenario: Whoever starts handles
- GIVEN an Approved order with null `handled_by` and dispatcher D
- WHEN D confirms Empezar a preparar
- THEN status becomes In Preparation with `handled_by` = D and the board and counters refresh

#### Scenario: Assigned dispatcher preserved
- GIVEN an Approved order assigned to X and dispatcher Y
- WHEN Y confirms Empezar a preparar
- THEN status becomes In Preparation and `handled_by` stays X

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
- THEN no change is applied, the neutral stale toast (`dispatch.errors.stale`) is shown and the board refreshes

#### Scenario: Start on changed status
- GIVEN two users start the same order and this user loses (server `WA001`)
- WHEN the action runs
- THEN the neutral stale toast (`dispatch.errors.stale`) is shown (no raw error) and the board refetch completes before the action ends

#### Scenario: Permission denied by server
- GIVEN the server rejects with `42501`
- WHEN the action runs
- THEN a permission error toast is shown and the board stays usable

#### Scenario: Action failure
- GIVEN the service rejects
- WHEN the action runs
- THEN an error toast is shown, the card stays and the board stays usable

### Requirement: Side panel content

Opening an order MUST show a SidePanel with: status badge + "Recibido el <fecha, hora>", close button, customer name, folio (last 4 bold), line "Vendedor: <name> · Total: <amount> · Contra entrega" (fixed text, no payment data read); DIRECCIÓN EXACTA with the address and an "Abrir en mapa" link to Google Maps built from the address text (`mapsUrl`, opens in a new tab, `rel="noopener noreferrer"`); CONTACTO with name, phone, a WhatsApp action (`openWhatsApp`) and a Llamar `tel:` link (`telUrl`); NOTAS DEL PEDIDO when present; "Mercaderia a despachar" table (checkbox + photo, product, lote/calidad, cajas) with "X de N cargado"; DESPACHADOR block. The DESPACHADOR block MUST be an editable selector (options: active users with role despachador, admin or supervisor, plus "Sin despachador") only for users with `pedidos.approve` and only for Approved or In Preparation orders; "Sin despachador" MUST be selectable only in Approved. For everyone else, and for Delivered/Cancelled/Pending orders, it MUST be plain text (name or "Sin despachador"). Choosing an option MUST call `assign_order_dispatcher` and refresh the board and panel. Missing address, phone or notes MUST degrade without errors (map link and contact actions hidden or disabled; notes block omitted).
(Previously: DESPACHADOR was always read-only)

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

#### Scenario: Dispatcher read-only without permission
- GIVEN an Approved order and a user without `pedidos.approve`
- WHEN the panel renders
- THEN DESPACHADOR is plain text with no select or input

#### Scenario: Dispatcher editable
- GIVEN an Approved order and a user with `pedidos.approve`
- WHEN the panel renders and another dispatcher is chosen
- THEN `assign_order_dispatcher` is called, the card shows "Despacha: <new name>" and the panel reflects it

#### Scenario: Unassign only in Approved
- GIVEN a user with `pedidos.approve`
- WHEN the selector renders for an In Preparation order
- THEN "Sin despachador" is not offered

#### Scenario: Read-only on closed orders
- GIVEN a Delivered or Cancelled order and a user with `pedidos.approve`
- WHEN the panel renders
- THEN DESPACHADOR is plain text

#### Scenario: Assign stale
- GIVEN the order left Approved/In Preparation meanwhile (server `WA001`)
- WHEN a dispatcher is chosen
- THEN the neutral stale toast (`dispatch.errors.stale`) is shown and the board is refetched

#### Scenario: Product without photo
- GIVEN a product with no `image_url`
- WHEN the goods table renders
- THEN a placeholder is shown instead of a broken image

### Requirement: Search, filters and order

The screen MUST provide: a search box matching customer name and folio (input sanitized via `sanitizeSearchTerm`; commas, parentheses and quotes never break the query); Despachador filter with "Todos", "Sin despachador" (null `handled_by`) and each active user with role despachador, admin or supervisor (from `user_profiles`, NOT the `dispatchers` table); date range (desde/hasta); and an order control "Más antiguos primero" / "Más recientes primero" (default oldest first). Filters MUST apply to all columns and their counters. A reversed date range (desde later than hasta), whether entered in the UI or read from the URL, MUST be normalized by swapping desde and hasta and then applied (it is not rejected nor ignored). Pagination is per column (see load-more); with a valid date range set, the range replaces the Entregados 7-day window (Entregados subtitle reads "En el rango de fechas"). Typing in search MUST NOT add browser history entries (replace), and filter changes made during the search debounce MUST NOT be lost.
(Previously: a reversed date range was not validated; it was applied as-is)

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

#### Scenario: Reversed range swapped
- GIVEN desde = 2026-12-20 and hasta = 2026-12-10 entered in the UI
- WHEN applied
- THEN the bounds are swapped (desde=2026-12-10, hasta=2026-12-20) and the swapped range is applied

#### Scenario: Reversed range in URL
- GIVEN `/despacho?desde=2026-12-20&hasta=2026-12-10`
- WHEN it loads
- THEN the range is normalized by swapping the bounds (desde=2026-12-10, hasta=2026-12-20) and applied

#### Scenario: Search does not pollute history
- GIVEN the user types in the search box
- WHEN the debounce fires
- THEN `q` is written with history replace (no new entry)

#### Scenario: Concurrent filter during debounce
- GIVEN text typed in search and, within the debounce window, another filter changed
- WHEN the debounce fires
- THEN both `q` and the other filter are present in the URL

### Requirement: URL parameters

Board state MUST be mirrored in the URL: `q`, `despachador` (`none` or user id), `desde`, `hasta`, `orden` (`antiguos`|`recientes`; default `antiguos` omitted) and `pedido` (open order id). Defaults MUST be omitted from the URL. Loading a URL MUST restore the state; invalid values MUST fall back to defaults. Opening a panel MUST set `pedido`; closing it MUST remove it using history replace (no new history entry). If the `pedido` order is not found, not accessible, or its status is Draft or Pending (not Despacho states), the panel MUST NOT open, an info toast (`dispatch.panel.notFound`) MUST be shown and `pedido` MUST be removed from the URL with history replace. An existing, accessible Cancelled order not on the board MUST open read-only with no workflow actions.
(Previously: Draft and Pending orders could be opened via deep link)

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

#### Scenario: Draft deep link
- GIVEN `?pedido=<id>` for a Draft order
- WHEN it loads
- THEN the order is not fetched for Despacho (status filter), so it is treated as not found: no panel opens, the same info toast as an unknown `pedido` (dispatch.panel.notFound) is shown and `pedido` is removed (replace)

#### Scenario: Cancelled deep link
- GIVEN `?pedido=<id>` for an existing Cancelled order not on the board
- WHEN it loads
- THEN the panel opens read-only without footer workflow actions

#### Scenario: Pending deep link
- GIVEN `?pedido=<id>` for a Pending order
- WHEN it loads
- THEN it is treated as not found: no panel opens, the info toast is shown and `pedido` is removed (replace)

#### Scenario: Invalid param
- GIVEN `?orden=zzz`
- WHEN it loads
- THEN default order applies

#### Scenario: Close clears param
- GIVEN a panel open
- WHEN it is closed
- THEN `pedido` is removed (history replace) and other params stay

### Requirement: Realtime

The board MUST subscribe to order cancellations (UPDATE with `status=Cancelled`) and, on event, show a toast, refresh columns and nav badges, and close the open panel if it is that order. Live refresh for status changes other than Cancelled is out of scope and deferred to a future change (not R3b).
(Previously: the out-of-scope sentence read "Live refresh for other status changes is out of scope (R3b)")

#### Scenario: Cancellation toast
- GIVEN an order visible and another user cancels it
- WHEN the event arrives
- THEN a toast is shown and the card disappears

#### Scenario: Open panel cancelled
- GIVEN its panel is open and the order is cancelled
- WHEN the event arrives
- THEN the panel closes and `pedido` is removed

### Requirement: Access control

The screen MUST require `canView('despacho')` as today. Action gating MUST derive from server permissions (`permission_matrix`), not role names: Empezar a preparar/Confirmar entrega with `despacho.edit`, Cancelar with `despacho.delete`, Despachador selector with `pedidos.approve`. The server RPCs are authoritative and MUST enforce the same gates; frontend gating does not replace them.
(Previously: Cancelar limited to admin/supervisor by role name; frontend gating relied on RLS)

#### Scenario: No permission
- GIVEN a user without `despacho` view
- WHEN navigating to `/despacho`
- THEN behavior is as before this change (no board data shown)

#### Scenario: Despachador role
- GIVEN a despachador user with `despacho.edit` and without `despacho.delete`
- WHEN the board renders
- THEN start and confirm actions are available, cancel is not and the Despachador selector is read-only

#### Scenario: Custom tenant matrix
- GIVEN a non-admin user whose tenant matrix grants `despacho.delete`
- WHEN the menu opens
- THEN Cancelar pedido is shown

#### Scenario: UI gate bypassed
- GIVEN a user without `despacho.edit` calling start directly
- WHEN the RPC runs
- THEN the server rejects with `42501`
