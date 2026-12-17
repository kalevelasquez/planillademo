# Delta for whatsapp-chat-ordering (NEW capability)

Chat ordering state machine (E1 unknown number, E2 known customer, E3 store "Pedido: N"). Text-only replies (free text inside the 24 h window). No new order status. Exact Spanish copy (voseo) is normative where quoted; unquoted copy is fixed in design.

## ADDED Requirements

### Requirement: Flow state and expiry
The bot MUST keep the ordering flow state per conversation. A flow with no inbound message for 24 h MUST be discarded silently (no message sent). Customer matching (exactly one customer per `normalize_sv_phone`) MUST decide E1 vs E2 when the flow starts. An ambiguous phone (conversation `customer_id` NULL and 2+ non-deleted customers of the tenant with that phone) MUST NOT start a flow: the bot stays silent (orchestrator decision 2026-12-16, revises "treat as E1"), and no customer may ever be created for that phone.

#### Scenario: Abandoned flow
- GIVEN a flow with the last inbound message 25 h ago
- WHEN the next inbound message arrives
- THEN the old flow is gone, nothing was sent in between, and the message starts a new flow

#### Scenario: Ambiguous phone
- GIVEN two customers share the phone (conversation `customer_id` NULL)
- WHEN the contact writes
- THEN `whatsapp_bot_context` reports `ambiguous: true`, no flow starts and the bot sends nothing
- AND if an order is attempted anyway, `whatsapp_bot_place_order` fails with SW008 and creates no customer

### Requirement: Keywords inside the flow
Inside a flow, normalized `CONFIRMAR` MUST confirm the current summary; `REINICIAR` MUST clear items and restart at the greeting; `SALIR` MUST discard the whole flow without creating an order and reply that the order was discarded. `CANCELAR`, `BAJA`, `STOP` and `PARAR` MUST remain opt-out keywords (see `whatsapp-consent`) and MUST also discard the flow. Unrecognized input MUST re-prompt the current step without changing state.

#### Scenario: SALIR discards
- GIVEN a flow with 2 items
- WHEN the customer sends "salir"
- THEN no customer and no order are created and the flow state is cleared

#### Scenario: REINICIAR
- GIVEN a flow with items at the summary step
- WHEN the customer sends "REINICIAR"
- THEN items are cleared and the bot sends the greeting/search prompt again

#### Scenario: CANCELAR stays opt-out
- GIVEN a flow in progress
- WHEN the customer sends "CANCELAR"
- THEN `opted_out` is recorded for both categories and the flow is discarded

### Requirement: E1 greeting and product search
For an unknown number the first message MUST receive a greeting asking what product they want. A free-text reply MUST be matched fuzzily against the tenant's active catalog and the bot MUST reply with up to 5 numbered options, each with name and an approximate price ("aprox.") with its catalog unit. Zero matches MUST re-prompt for another search. Replying with a number 1..5 MUST select that option; any other number MUST re-prompt.

#### Scenario: Five options
- GIVEN the catalog contains 8 products matching "aguacate"
- WHEN the customer sends "aguacate"
- THEN the reply lists exactly 5 numbered options, each with an approximate price

#### Scenario: No match
- WHEN the search matches nothing
- THEN the bot asks to try another word and state is unchanged

#### Scenario: Invalid option
- GIVEN 5 options shown
- WHEN the customer replies "9"
- THEN the bot re-prompts the options without selecting anything

### Requirement: Quantity, unit and stock
After a selection the bot MUST ask the quantity using the product's effective sale unit (see `product-sale-unit`): the product override, else the tenant default, else "unidad". Options, quantity prompts and summaries MUST use the singular form for 1 and the plural otherwise ("1 caja", "5 cajas"). A non-positive or non-integer quantity MUST re-prompt. If the quantity exceeds available stock the bot MUST reply that only N are available and offer alternatives of the same fruit with a different type or caliber (up to the same numbered-options mechanism). If it fits, the item MUST be added and the bot MUST ask "¿algo más?".

#### Scenario: Stock shortage
- GIVEN available_quantity 3 and the customer asks 5
- WHEN processed
- THEN the bot says only 3 are available and offers same-fruit alternatives of another type/caliber, adding nothing

#### Scenario: Unit from product override
- GIVEN the tenant default unit is "bolsa" and the selected product's unit is "caja"
- WHEN the bot asks the quantity
- THEN the prompt says "cajas", not "bolsas" or "unidades"

#### Scenario: Unit from tenant default
- GIVEN the selected product has no unit (NULL) and the tenant default is "bolsa"
- WHEN the customer adds 1 item
- THEN the summary line reads "1 bolsa"

#### Scenario: Algo más
- GIVEN an item was added
- WHEN the customer answers "sí"
- THEN a new search starts; WHEN the answer is "no" THEN the summary is shown

### Requirement: Summary and confirmation (E1)
The summary MUST list each item with quantity, unit and approximate price and a total labeled approximate, then offer CONFIRMAR / REINICIAR / SALIR. After CONFIRMAR the bot MUST ask the full name and then the delivery address (each validated non-empty), show a final summary (items, name, address) and require CONFIRMAR again. Prices shown MUST be approximate; the order total is decided by staff on approval.

#### Scenario: Two-step confirmation
- GIVEN the customer confirmed the summary
- WHEN they provide name and address
- THEN a final summary is shown and no order exists until the second CONFIRMAR

#### Scenario: Empty name
- WHEN the customer replies with blank text to the name question
- THEN the bot re-asks the name

### Requirement: Order creation (E1)
On the final CONFIRMAR the system MUST create the customer with the WhatsApp phone (normalized) and one order with status `Pending`, `origin='web'`, `channel='whatsapp'`, `seller_id` NULL and `delivery_address` = the given address, reverifying stock atomically. It MUST then send an "order received" reply with the order number. If stock no longer suffices the order MUST NOT be created and the bot MUST say which item is short and return to the summary.

#### Scenario: New customer order
- GIVEN an unknown number completed E1
- WHEN the final CONFIRMAR arrives
- THEN 1 customer (phone = normalized wa_id) and 1 Pending whatsapp order exist and the reply contains the order number

#### Scenario: Oversold meanwhile
- GIVEN stock dropped between summary and CONFIRMAR
- WHEN confirmed
- THEN no order is created and the bot reports the shortage

#### Scenario: Idempotent confirm
- GIVEN the same CONFIRMAR wamid is redelivered
- THEN no second order is created

### Requirement: E2 known customer
For a number matching exactly one customer the bot MUST greet them by name and MUST NOT ask the name. Product, quantity and stock steps MUST behave as E1. Before the final summary it MUST ask to confirm the saved address: `1` = use the saved address, `2` = another address (the bot then asks for it). If the customer has no saved address the bot MUST ask for it directly. A new address MUST be stored only in that order's `delivery_address` and MUST NOT modify `customers.address`. Final summary and CONFIRMAR as E1; the existing customer is reused.

#### Scenario: Saved address
- GIVEN customer "Ana" with address A
- WHEN she answers "1" to the address question
- THEN the order is created with `delivery_address` = A (or NULL falling back to A) and no name question was asked

#### Scenario: Another address
- GIVEN customer address A
- WHEN she answers "2" and sends address B
- THEN the order has `delivery_address` = B and `customers.address` is still A

#### Scenario: Greeting by name
- WHEN a known customer starts a flow
- THEN the greeting includes the customer's name

### Requirement: E3 order from the store
A first message containing `Pedido: N` (case-insensitive, N = order number) MUST be parsed. 3a: the order exists, belongs to the customer resolved from the sender's phone and is `Pending` → reply that the order was received ("¡Recibimos tu pedido N.º X! ✅ Lo vamos a revisar…"); no order is created. 3b: not found or belongs to another customer → reply "No encontramos el pedido…" asking what they need, then continue as E1/E2. 3c: no order number in a store-origin message → reply that the order was not registered and that the bot will help build it, then continue as E1/E2. The order number alone MUST NOT disclose any data of another customer's order.

#### Scenario: 3a received
- GIVEN Pending order 123 of the customer matching the phone
- WHEN the message "Hola! Pedido: 123" arrives
- THEN the bot replies "¡Recibimos tu pedido N.º 123! ✅ …" and creates nothing

#### Scenario: 3a guest order
- GIVEN a guest store order whose customer was created with the same normalized phone
- WHEN its "Pedido: N" message arrives
- THEN it resolves as 3a

#### Scenario: 3b foreign order
- GIVEN order 123 belongs to another customer
- WHEN "Pedido: 123" arrives
- THEN the reply is the "No encontramos el pedido…" text, nothing about order 123 is revealed, and the flow continues as E1/E2

#### Scenario: 3c no number
- GIVEN a store message with no "Pedido: N"
- THEN the bot says the order was not registered, offers help, and continues as E1/E2

### Requirement: No unsolicited prompt on first contact
The 2a behavior of sending a consent prompt on the first message MUST be removed; the first reply is the flow greeting (or the 3a/3b/3c reply).

#### Scenario: First message
- GIVEN a customer with no consent rows
- WHEN they write for the first time
- THEN no consent question is sent before the order is confirmed
