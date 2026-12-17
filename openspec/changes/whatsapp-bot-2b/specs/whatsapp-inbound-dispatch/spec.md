# Delta for whatsapp-inbound-dispatch (modifies 2a)

## ADDED Requirements

### Requirement: Dispatch priority
For each claimed inbound text the dispatcher MUST evaluate, in order: (1) opt-out keywords (`BAJA`, `STOP`, `PARAR`, `CANCELAR`); (2) a pending consent question (SI/NO); (3) an active ordering flow (keywords CONFIRMAR, REINICIAR, SALIR and step input); (4) a new flow start (including `Pedido: N`). Exactly one branch MUST handle a message.

#### Scenario: Opt-out inside a flow
- GIVEN an active ordering flow
- WHEN the customer sends "baja"
- THEN the opt-out branch handles it and the flow is discarded

#### Scenario: SI during the flow
- GIVEN a flow at the quantity step and no pending consent question
- WHEN the customer sends "SI"
- THEN it is treated as flow input (re-prompt), never as consent

### Requirement: SALIR leaves the flow
Normalized `SALIR` MUST discard the active flow without recording any consent change and reply with a short confirmation; with no active flow it MUST be ignored or answered with the greeting.

#### Scenario: SALIR is not an opt-out
- GIVEN an active flow
- WHEN the customer sends "SALIR"
- THEN the flow is discarded and no `whatsapp_consents` row is written

## MODIFIED Requirements

### Requirement: Customer matching
During the claim, each conversation with `customer_id` NULL and a wa_id MUST be linked when exactly one customer of the tenant satisfies `normalize_sv_phone(phone) = wa_id`. Zero or multiple matches, or BSUID-only contacts, MUST stay unlinked. A conversation linked this way MUST start E2 (known customer); an unlinked one with zero matches MUST start E1; an unlinked one with multiple matches (ambiguous phone) MUST NOT start a flow and the bot stays silent. After an E1 order creates the customer, the conversation MUST be linked to it.

#### Scenario: Ambiguous phone
- GIVEN two customers share the phone
- THEN `customer_id` stays NULL, no flow starts and the bot sends nothing

#### Scenario: Link after E1
- GIVEN an E1 flow just created the customer
- THEN the conversation `customer_id` points to the new customer

### Requirement: Chat opt-in validity (replaces "SI valid only after the 2a prompt")
`SI`/`NO` MUST be accepted as a consent answer only while a consent question is pending in the conversation state and within 24 h of it. Otherwise it MUST be ignored for consent purposes.

#### Scenario: SI without pending question
- GIVEN no pending consent question
- WHEN the customer sends "Sí"
- THEN nothing is recorded
