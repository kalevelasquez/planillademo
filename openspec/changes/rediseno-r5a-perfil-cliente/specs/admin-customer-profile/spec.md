# Admin Customer Profile Specification

## Purpose

Staff-facing profile at `/clientes/:id`: customer data, purchase KPIs, order history and quick actions (PDF 08/10, without "Su pedido de siempre").

## Requirements

| ID | Requirement |
|----|-------------|
| ACP-01 | The system MUST serve `/clientes/:id` to users with `clientes.can_view`; data scope is RLS. Missing, deleted, malformed id, out-of-scope or no permission MUST render one "not found or no access" state with a link to `/clientes`. |
| ACP-02 | Header MUST show avatar initials, business name, status chip (Activo/Inactivo), price list chip, guest/linked badges, "Cliente desde {month year}" from `created_at`, contact, phone with WhatsApp action, address (municipality, else department, else "Sin dirección"; full address as second line) and seller (or "Sin asignar" in alert color). |
| ACP-03 | "Hacer pedido" MUST select the customer and open `/catalogo`. The "…" menu MUST offer Editar, Asignar vendedor (admin/supervisor only), Vincular/Desvincular cuenta (same rule as the list), Desactivar/Reactivar (confirmation). Editar MUST open the same create/edit modal as the list (email, internal notes, read-only linked-account indicator). Successful changes MUST refresh the header. |
| ACP-04 | KPIs MUST use only sale statuses (Approved, In Preparation, Delivered): Total comprado + "En N pedidos"; Compra cada N días; Sin comprar desde. All rows MUST be counted beyond 1000. |
| ACP-05 | Cadence = median of day gaps between distinct El Salvador purchase days, rounded, min 1; needs ≥3 sale orders and ≥3 distinct days, else "Sin datos suficientes". Usual weekday = unique most frequent SV weekday; ties show no weekday. |
| ACP-06 | "Sin comprar desde" = SV calendar days since last sale order (0 → "hoy") plus its date; informational tone only; no sales → "Aún no tiene compras". |
| ACP-07 | History MUST list non-Draft orders (incl. Cancelled), newest first, 10 per page, with total count, number, SV date, note, "N productos · M cajas" (distinct name/caliber/quality; sum of quantities), status badge, total. Row click opens `/pedidos/:id`. |
| ACP-08 | Row menu MUST offer Volver a pedir (existing duplicate flow, then `/resumen-pedido`), Ver detalle, Ver PDF. No recurring-order control MAY render anywhere. |
| ACP-09 | Customer, KPIs and history MUST load/fail independently (skeleton, inline error + retry). |
| ACP-10 | Below `lg` blocks MUST stack and menus MUST open as sheets. All new strings MUST exist in es/en under `customerProfile` with real English. |

### Scenario: Out-of-scope customer (ACP-01)
- GIVEN a seller with `own` scope opens another seller's customer
- WHEN the profile loads
- THEN the not-found/no-access state shows, without revealing existence

### Scenario: Malformed id (ACP-01)
- GIVEN `/clientes/abc`
- WHEN the view mounts
- THEN no customer query is sent and not-found shows

### Scenario: Address fallback (ACP-02)
- GIVEN municipality null, department "La Libertad", address "Col. Escalón"
- THEN "La Libertad" shows with "Col. Escalón" below

### Scenario: Seller-only menu (ACP-03)
- GIVEN role vendedor
- WHEN the "…" menu opens
- THEN "Asignar vendedor" and link actions are absent

### Scenario: Edit from profile (ACP-03)
- GIVEN a linked customer
- WHEN Editar is chosen and saved with a new phone
- THEN the modal showed the linked indicator and the header shows the new phone

### Scenario: Deactivate (ACP-03)
- GIVEN an active customer
- WHEN Desactivar is confirmed
- THEN status becomes inactivo and the chip shows Inactivo

### Scenario: D2 totals (ACP-04)
- GIVEN orders Delivered $100, Approved $50, Pending $30, Cancelled $20
- THEN Total comprado = $150 "En 2 pedidos" and history count = 4

### Scenario: More than 1000 sale orders (ACP-04)
- GIVEN 1,250 sale orders
- THEN the total sums all 1,250

### Scenario: Weekly Monday buyer (ACP-05)
- GIVEN sale orders on four consecutive Mondays (SV)
- THEN "Compra cada 7 días · normalmente los lunes"

### Scenario: Late-night UTC order (ACP-05)
- GIVEN an order at Tue 03:00 UTC (Mon 21:00 SV)
- THEN it counts as Monday

### Scenario: Too few orders (ACP-05)
- GIVEN 2 sale orders
- THEN cadence shows "Sin datos suficientes"

### Scenario: Weekday tie (ACP-05)
- GIVEN 2 Monday and 2 Thursday purchases
- THEN cadence shows without weekday

### Scenario: Days since (ACP-06)
- GIVEN last sale 2026-11-24 SV and today 2026-12-14 SV
- THEN "hace 20 días · Su último pedido fue el 24 nov", neutral tone

### Scenario: Line summary (ACP-07)
- GIVEN items (Manzana 100 x3), (Manzana 100 x2 other lot), (Pera 80 x1)
- THEN "2 productos · 6 cajas"

### Scenario: Volver a pedir (ACP-08)
- GIVEN a Delivered row
- WHEN Volver a pedir is confirmed and items resolve
- THEN a draft is created and `/resumen-pedido` opens; skipped items are warned

### Scenario: Menu does not navigate (ACP-07/08)
- WHEN the row menu trigger is clicked
- THEN the menu opens and no navigation occurs

### Scenario: History fails alone (ACP-09)
- GIVEN history query fails, customer and KPIs succeed
- THEN header and KPIs render; history shows error + Reintentar

### Scenario: Mobile (ACP-10)
- GIVEN width 390px
- THEN header, KPIs, history stack in one column and menus open as sheets
