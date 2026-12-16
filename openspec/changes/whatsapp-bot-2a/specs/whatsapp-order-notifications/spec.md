# Delta for whatsapp-order-notifications (NEW capability)

## ADDED Requirements

### Requirement: Status change enqueues a notification
An `AFTER UPDATE OF status ON orders` trigger MUST enqueue one outbox row (event `order_status`, category `utility`, dedupe `order_status:<order_id>:<status>`) when `channel='whatsapp'`, status actually changed, and the new status is one of `Approved`, `In Preparation`, `Delivered`, `Cancelled`.

#### Scenario: Approve a WhatsApp order
- GIVEN an enabled account and a Pending order `channel='whatsapp'` whose customer resolves to a wa_id
- WHEN staff runs `approve_web_order`
- THEN exactly 1 outbox row exists with kind `text`, payload `{body, vars:{business_name, order_number, status_label}}`, `order_id` and `customer_id` set

#### Scenario: Store order is ignored
- WHEN an order with `channel='tienda'` changes status
- THEN no outbox row is written

#### Scenario: Same status twice
- WHEN the same transition is replayed
- THEN the dedupe key prevents a second row

### Requirement: Recipient resolution and consent
The recipient MUST be the wa_id of the most recent conversation linked to the customer, else `normalize_sv_phone(customers.phone)`; if none, skip. If the current `utility` consent is `opted_out`, skip.

#### Scenario: Customer opted out
- GIVEN utility current = opted_out
- WHEN the order is delivered
- THEN nothing is enqueued

### Requirement: Never break order updates
Any error inside the notification path MUST be caught (`EXCEPTION WHEN OTHERS` → `RAISE WARNING`) so the order UPDATE commits.

#### Scenario: Enqueue failure
- GIVEN the enqueue raises
- WHEN the status changes
- THEN the order keeps the new status and no outbox row exists

### Requirement: Message content
Body text MUST be Spanish, use the status labels (Aprobado, En preparación, Entregado, Cancelado), and MUST NOT include `rejection_reason`.
