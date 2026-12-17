# Delta for whatsapp-order-notifications (modifies 2a)

No new order status. Matrix: SI = Approved, In Preparation, Delivered, Cancelled; Minimal (and no consent row) = In Preparation, Cancelled; BAJA = none.

## MODIFIED Requirements

### Requirement: Status change enqueues a notification
An `AFTER UPDATE OF status ON orders` trigger MUST enqueue one outbox row (event `order_status`, category `utility`, dedupe `order_status:<order_id>:<status>`) when `channel='whatsapp'`, status actually changed, the new status is one of `Approved`, `In Preparation`, `Delivered`, `Cancelled`, and the customer's current utility level allows that status per the matrix below.

| Utility level | Notified statuses |
|---|---|
| opted_in (SI) | Approved, In Preparation, Delivered, Cancelled |
| minimal | In Preparation, Cancelled |
| opted_out / BAJA | none |
| no consent row (treated as minimal, user decision 2026-12-16) | In Preparation, Cancelled |

#### Scenario: Approve a WhatsApp order (SI)
- GIVEN an enabled account, a Pending `channel='whatsapp'` order and utility opted_in
- WHEN staff runs `approve_web_order`
- THEN exactly 1 outbox row exists with kind `text`, payload `{body, vars:{business_name, order_number, status_label}}`, `order_id` and `customer_id` set

#### Scenario: Minimal skips Approved and Delivered
- GIVEN utility level minimal
- WHEN the order goes Approved, then In Preparation, then Delivered
- THEN only the In Preparation notice is enqueued

#### Scenario: Minimal still gets Cancelled
- GIVEN utility level minimal
- WHEN the order is Cancelled
- THEN 1 outbox row is enqueued

#### Scenario: No consent row behaves as minimal
- GIVEN a customer with no utility consent row (e.g. a store-only customer never asked)
- WHEN the order goes Approved, then In Preparation, then Delivered
- THEN only the In Preparation notice is enqueued

#### Scenario: BAJA
- GIVEN utility opted_out
- WHEN any status changes
- THEN nothing is enqueued

#### Scenario: Store order is ignored
- WHEN an order with `channel='tienda'` changes status
- THEN no outbox row is written

#### Scenario: Same status twice
- WHEN the same transition is replayed
- THEN the dedupe key prevents a second row

### Requirement: Recipient resolution and consent
The recipient MUST be the wa_id of the most recent conversation linked to the customer, else `normalize_sv_phone(customers.phone)`; if none, skip. The consent filter MUST be applied by event per the matrix both when enqueuing and again when the sender dispatches the row (a level change between enqueue and send MUST be honored). Any utility level not recognized by the code MUST be treated as minimal at most.

#### Scenario: Level downgraded before send
- GIVEN an Approved notice queued while level was SI and the customer sends BAJA before delivery
- WHEN the sender processes the row
- THEN it is not sent

#### Scenario: Minimal at send time
- GIVEN a Delivered notice queued, and the customer's level becomes minimal before send
- WHEN the sender processes it
- THEN it is not sent

#### Scenario: Customer opted out
- GIVEN utility current = opted_out
- WHEN the order is delivered
- THEN nothing is enqueued
