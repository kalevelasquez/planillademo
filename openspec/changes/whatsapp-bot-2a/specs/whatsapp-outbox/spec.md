# Delta for whatsapp-outbox

## MODIFIED Requirements

### Requirement: Enqueue outbound
`whatsapp_enqueue_outbound` MUST accept `p_customer_id uuid DEFAULT NULL` and `p_category text DEFAULT 'service'` (`service|utility|marketing`). It MUST return `reason='no_consent'` without inserting when category is `marketing` and current marketing consent ≠ `opted_in`, or category is `utility` and current utility consent = `opted_out`. Existing reasons (`disabled`, `no_account`, `duplicate`) are unchanged.
(Previously: no customer/category, no consent check.)

#### Scenario: Marketing without opt-in
- WHEN a marketing row is enqueued for a customer without opted_in
- THEN `{enqueued:false, reason:'no_consent'}` and 0 rows

### Requirement: Claim
`whatsapp_outbox_claim` MUST additionally return `event_type`, `category`, `template jsonb` (enabled tenant template for the event_type or NULL) and `consent_ok boolean` evaluated at claim time.
(Previously: returned only routing/lease fields.)

#### Scenario: Opt-out while queued
- GIVEN a utility row enqueued, then the customer sends BAJA
- WHEN claimed
- THEN `consent_ok=false`

### Requirement: Finish
`whatsapp_outbox_finish` MUST accept `p_result='cancelled'`, which sets status `cancelled` with the given error code (e.g. `no_consent`) and clears the lease.
(Previously: sent | pending | dead | template_required.)

### Requirement: Sender consent guard
The sender MUST NOT call the provider for a row with `consent_ok=false`; it finishes it `cancelled` with code `no_consent` and counts it in a new summary field `cancelled`.

#### Scenario: Guard
- GIVEN a claimed row with `consent_ok=false`
- THEN provider.send is not called and finish receives `cancelled`
