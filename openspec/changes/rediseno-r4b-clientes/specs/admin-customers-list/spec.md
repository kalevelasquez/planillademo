# Admin Customers List Specification

## Purpose

Staff list at `/clientes` (PDF 07/10): find customers, see price list and seller, act per row, and assign sellers in bulk.

## Requirements

| ID | Requirement |
|----|-------------|
| ACL-01 | Header MUST show eyebrow "Operación", title, description and "+ Nuevo cliente" (opens the shared create modal). The status/department filters panel MUST NOT render. |
| ACL-02 | Chips Todos / Mayoreo / Cliente / Empleado / Inactivos MUST be single-select. Price chips filter `price_type`; Inactivos filters `status='inactivo'`. Counts MUST be global (ignore search and page), respect "Ocultar invitados", exclude deleted rows, and show "—" while loading or on error. |
| ACL-03 | Search (empresa, contacto, teléfono…) and "Ocultar invitados" (CGV-01) MUST keep working and combine with the chip. Changing chip, search or guests toggle MUST reset to page 1 and clear selection. |
| ACL-04 | Row MUST show avatar initials, business name as link to `/clientes/:id`, contact below (omitted if empty), guest/linked badges, phone with an always-visible WhatsApp button (hidden without phone), Ciudad = municipality else department else "—", price-list chip (Mayoreo/Cliente/Empleado), seller name or "Sin asignar" in alert color. |
| ACL-05 | `empleado` rows MUST show "Compras se descuentan en planilla" under the chip. |
| ACL-06 | Inactive rows MUST render dimmed with an "Inactivo" badge; they stay in Todos and price chips. |
| ACL-07 | Row menu MUST offer: Hacer pedido (primary; selects customer, opens `/catalogo`), Asignar vendedor (`canAssignSeller` only), Historial de pedidos (→ `/clientes/:id`), Editar cliente (shared modal), Vincular/Desvincular cuenta (`canManageCustomerLink`), separator, Desactivar (active rows, destructive) or Reactivar (inactive rows, non-destructive). |
| ACL-08 | Desactivar / Reactivar MUST ask confirmation, then set `status='inactivo'` / `'activo'` (never `deleted_at`), refresh row and counts. |
| ACL-09 | When `canAssignSeller` and N>0 active non-guest customers lack a seller, a warning banner MUST show "N clientes sin vendedor…" with "Asignar en grupo", which shows only unassigned customers until "Ver todos". When ALL active non-guest customers lack a seller the banner MUST read "Ningún cliente tiene vendedor asignado" instead. |
| ACL-10 | With `canAssignSeller`, rows MUST have selection checkboxes; guests MUST NOT be selectable. A bulk bar MUST offer "Asignar vendedor": pick seller → assign each selected customer → summary "X asignados, Y fallaron" listing failed names. Afterwards list and counts refresh and selection clears. |
| ACL-11 | Below 1024px the list MUST render cards (never table and cards together), menus as sheets, "Cargar más" pagination; desktop keeps numbered pagination. |
| ACL-12 | All new strings MUST exist in es/en under `customers.list` with real English. |

### Scenario: Chip counts ignore search (ACL-02)
- GIVEN 5 mayoreo, 5 cliente, 1 empleado non-guest customers
- WHEN the user searches "ceiba"
- THEN chips still read Todos 11, Mayoreo 5, Cliente 5, Empleado 1

### Scenario: Counts respect guests toggle (ACL-02)
- GIVEN 2 guest customers with `price_type='cliente'`
- WHEN "Ocultar invitados" is unchecked
- THEN Todos and Cliente counts each grow by 2

### Scenario: Inactivos chip (ACL-02, ACL-06)
- GIVEN one inactive customer
- WHEN Inactivos is chosen
- THEN the query filters `status='inactivo'` and the row shows dimmed with "Inactivo"

### Scenario: Ciudad fallback (ACL-04)
- GIVEN municipality null and department "La Libertad"
- THEN Ciudad shows "La Libertad"

### Scenario: Name opens profile (ACL-04)
- WHEN the business name is clicked
- THEN `/clientes/:id` opens

### Scenario: Seller role menu (ACL-07)
- GIVEN role vendedor
- WHEN the menu opens
- THEN Asignar vendedor and link actions are absent; no checkboxes nor banner render

### Scenario: Deactivate (ACL-08)
- GIVEN an active customer
- WHEN Desactivar is confirmed
- THEN `updateCustomer(id,{status:'inactivo'})` is called and the row dims

### Scenario: Deactivate cancelled (ACL-08)
- WHEN the confirmation is cancelled
- THEN no update is sent

### Scenario: Reactivate (ACL-07, ACL-08)
- GIVEN an inactive customer
- THEN the menu shows Reactivar (not Desactivar); confirming calls `updateCustomer(id,{status:'activo'})`

### Scenario: Nobody has a seller (ACL-09)
- GIVEN every active non-guest customer lacks a seller
- THEN the banner reads "Ningún cliente tiene vendedor asignado" with "Asignar en grupo"

### Scenario: Banner hidden (ACL-09)
- GIVEN every active non-guest customer has a seller
- THEN no banner renders

### Scenario: Group filter (ACL-09)
- WHEN "Asignar en grupo" is clicked
- THEN only unassigned customers list and "Ver todos" restores the full list

### Scenario: Bulk partial failure (ACL-10)
- GIVEN 3 selected customers and the 2nd update fails
- WHEN a seller is assigned
- THEN the summary reads "2 asignados, 1 falló" naming the 2nd, and list/counts refetch

### Scenario: Guest not selectable (ACL-10)
- GIVEN guests visible
- WHEN "select all" is checked
- THEN guest rows stay unselected and disabled

### Scenario: Mobile (ACL-11)
- GIVEN width 390px
- THEN cards render, no table exists, and the menu opens as a sheet
