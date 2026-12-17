# Delta for order-delivery-address (NEW capability)

## ADDED Requirements

### Requirement: Per-order delivery address column
`orders` MUST have a nullable `delivery_address` text column (additive migration, no backfill). Existing orders MUST remain valid with NULL.

#### Scenario: Legacy orders
- GIVEN orders created before the migration
- THEN `delivery_address` is NULL and nothing else changes

### Requirement: Effective address rule
The effective delivery address of an order MUST be `orders.delivery_address` when it is non-blank, otherwise `customers.address`, otherwise empty. A per-order address MUST NOT alter `customers.address`.

#### Scenario: Own address wins
- GIVEN order address B and customer address A
- THEN the effective address is B

#### Scenario: Fallback
- GIVEN order address NULL (or blank) and customer address A
- THEN the effective address is A

#### Scenario: Neither
- GIVEN both empty
- THEN the effective address is empty and consumers degrade without errors

### Requirement: Chat orders set the address
Orders created by the chat flow MUST store the address confirmed or supplied in the flow in `delivery_address` (E1: the typed address; E2: the saved one or the new one). Orders from the store and internal orders MAY leave it NULL.

#### Scenario: E2 option 2
- GIVEN a known customer chooses option 2 with address B
- THEN the order stores B and a second order by the same customer using option 1 resolves to the customer's address A

### Requirement: Display in admin
Order detail, Pedidos (expanded row and Entrega column) and Despacho (side panel and map link) MUST show the effective address (see MODIFIED requirements in `admin-orders-list` and `admin-dispatch-board`). The customer profile continues to show `customers.address`.
