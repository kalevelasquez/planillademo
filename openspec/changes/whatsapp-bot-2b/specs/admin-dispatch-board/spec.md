# Delta for admin-dispatch-board

## MODIFIED Requirements

### Requirement: Side panel content

Opening an order MUST show a SidePanel with: status badge + "Recibido el <fecha, hora>", close button, customer name, folio (last 4 bold), line "Vendedor: <name> · Total: <amount> · Contra entrega" (fixed text, no payment data read); DIRECCIÓN EXACTA with the order's effective delivery address (`orders.delivery_address` if set, otherwise the customer address) and an "Abrir en mapa" link to Google Maps built from that same address text (`mapsUrl`, opens in a new tab, `rel="noopener noreferrer"`); CONTACTO with name, phone, a WhatsApp action (`openWhatsApp`) and a Llamar `tel:` link (`telUrl`); NOTAS DEL PEDIDO when present; "Mercaderia a despachar" table (checkbox + photo, product, lote/calidad, cajas) with "X de N cargado"; DESPACHADOR read-only (name or "Sin despachador"). Missing address, phone or notes MUST degrade without errors (map link and contact actions hidden or disabled; notes block omitted).

#### Scenario: Maps link
- GIVEN an order with address "Col. Escalón, San Salvador"
- WHEN the panel renders
- THEN "Abrir en mapa" links to a Google Maps search URL-encoding that text

#### Scenario: Order address used
- GIVEN an order with delivery address "B" and customer address "A"
- WHEN the panel renders
- THEN DIRECCIÓN EXACTA shows "B" and the map link encodes "B"

#### Scenario: Customer address fallback
- GIVEN an order with no delivery address and customer address "A"
- WHEN the panel renders
- THEN DIRECCIÓN EXACTA shows "A"

#### Scenario: Contact links
- GIVEN customer phone "7806-5536"
- WHEN the panel renders
- THEN WhatsApp opens via `openWhatsApp` and Llamar is a `tel:` link of the normalized number

#### Scenario: Missing data
- GIVEN no address (order or customer), phone or notes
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
