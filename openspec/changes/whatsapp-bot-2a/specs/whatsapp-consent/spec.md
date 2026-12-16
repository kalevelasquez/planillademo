# Delta for whatsapp-consent (NEW capability)

## ADDED Requirements

### Requirement: Append-only consent ledger
The system MUST store every consent change as a new row in `whatsapp_consents` (tenant, customer or wa_id, category `marketing|utility`, status `opted_in|opted_out`, source `chat|staff`, evidence, actor, timestamp). Rows MUST NOT be updatable or deletable by `authenticated` or `service_role`.

#### Scenario: Update is denied
- GIVEN a consent row exists
- WHEN any client role runs UPDATE or DELETE on it
- THEN the statement fails with 42501 and the row is unchanged

#### Scenario: Evidence is mandatory per source
- GIVEN source `chat` without `evidence_wamid`, or source `staff` without a note of 3..500 chars
- WHEN inserted
- THEN it fails with 23514

#### Scenario: Opt-in requires a known customer
- GIVEN a row with status `opted_in` and `customer_id` NULL
- WHEN inserted
- THEN it fails with 23514 (opt-out MAY carry only `wa_id`)

### Requirement: Current consent state
`whatsapp_consent_current(tenant, customer, wa_id, category)` MUST return the status of the latest row matching the customer OR the wa_id for that category, or NULL if none. Opt-in is never implied by purchases or by having a phone.

#### Scenario: Latest row wins
- GIVEN opted_in at t1 and opted_out at t2 > t1
- THEN current = `opted_out`

#### Scenario: wa_id-only opt-out applies to the matched customer
- GIVEN an opted_out row by wa_id `503XXXXXXXX` (no customer) and later the customer with that phone is matched
- THEN current for that customer = `opted_out` unless a newer opted_in exists

### Requirement: Opt-out keywords
An inbound text whose normalized body (trim, uppercase, no accents/punctuation) equals exactly `BAJA`, `STOP`, `PARAR` or `CANCELAR` MUST record `opted_out` for both categories (evidence = its wamid) and enqueue a confirmation text, idempotently per wamid.

#### Scenario: BAJA from unmatched contact
- GIVEN a wa_id with no matched customer
- WHEN it sends "baja."
- THEN 2 opted_out rows keyed by wa_id are stored and 1 confirmation is enqueued (dedupe `consent_optout:<wamid>`)

#### Scenario: Not an exact keyword
- WHEN the body is "quiero cancelar mi pedido"
- THEN no consent row is written

### Requirement: Chat opt-in
For a matched customer with no consent rows and not prompted in the last 30 days, the bot MUST send one opt-in question and record `consent_prompt_at` in conversation state. A reply normalized to `SI` within 24 h of the prompt MUST record `opted_in` for both categories with its wamid and enqueue a confirmation. `SI` without a pending prompt MUST be ignored.

#### Scenario: SI without prompt
- GIVEN no prompt in the last 24 h
- WHEN the customer sends "Sí"
- THEN nothing is recorded

### Requirement: Staff consent from customer profile
`set_customer_whatsapp_consent(customer, category, status, note)` MUST require `assert_internal_user()` + clientes edit permission, the customer in the caller's tenant, and a note of 3..500 chars; it stores source `staff` and actor = `auth.uid()`.

#### Scenario: Other tenant
- WHEN staff of tenant B targets a customer of tenant A
- THEN it fails and nothing is stored
