# Delta for admin-orders-list

## MODIFIED Requirements

### Requirement: Row columns and waiting time

Rows MUST show Cliente, Canal chip, Vendedor ("Sin asignar" if null), Esperando (elapsed since `created_at`, flagged alert when >= 1 day), Pago ("Contra entrega" for web orders, "—" otherwise) and Entrega (the order's effective delivery address: `orders.delivery_address` if set, otherwise the customer address, "—" if neither). Storage gains only the nullable `orders.delivery_address` (see `order-delivery-address`).

#### Scenario: Overdue waiting
- GIVEN an order created 26 hours ago
- WHEN rendered
- THEN Esperando shows alert styling

#### Scenario: Payment by origin
- GIVEN a web order and an internal order
- WHEN rendered
- THEN Pago shows "Contra entrega" and "—"

#### Scenario: Order address wins
- GIVEN an order with delivery address "B" and customer address "A"
- WHEN rendered
- THEN Entrega shows "B"

#### Scenario: Fallback to customer address
- GIVEN an order with no delivery address and customer address "A"
- WHEN rendered
- THEN Entrega shows "A"

### Requirement: Expandable row

At most one row MUST be expanded; expanding another collapses the first. The expansion MUST show items (name, caliber, quality, lot, qty), notes and the effective delivery address (order's own, else the customer's).

#### Scenario: Single expansion
- GIVEN row A expanded
- WHEN row B is expanded
- THEN A collapses

#### Scenario: Expansion shows the order address
- GIVEN an order with its own delivery address
- WHEN its row expands
- THEN that address (not the customer's) is shown
