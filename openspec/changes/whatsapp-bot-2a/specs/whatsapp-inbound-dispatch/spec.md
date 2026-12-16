# Delta for whatsapp-inbound-dispatch (NEW capability)

## ADDED Requirements

### Requirement: Post-ingest hook
After a successful `whatsapp_ingest` for an enabled account, the webhook MUST invoke the injected `onInbound({tenantId, wamids})` with the inbound text wamids of that group. Hook errors MUST be logged (masked) and MUST NOT change the 200 response. Without `onInbound` behavior equals Etapa 1.

#### Scenario: Hook throws
- WHEN `onInbound` rejects
- THEN the webhook still answers 200 and logs WARN without the full phone

#### Scenario: Disabled account
- GIVEN ingest returns `enabled=false`
- THEN `onInbound` is not called

### Requirement: Idempotent claim
`whatsapp_bot_claim_inbound(p_tenant_id, p_wamids)` (service_role only) MUST atomically set `bot_processed_at=now()` on inbound text messages of that tenant where it is NULL and return only those rows. A Meta retry MUST return zero rows.

#### Scenario: Retry
- GIVEN the same wamid claimed once
- WHEN claimed again
- THEN 0 rows and no reply enqueued

### Requirement: Customer matching
During the claim, each conversation with `customer_id` NULL and a wa_id MUST be linked when exactly one customer of the tenant satisfies `normalize_sv_phone(phone) = wa_id`. Zero or multiple matches, or BSUID-only contacts, MUST stay unlinked.

#### Scenario: Ambiguous phone
- GIVEN two customers share the phone
- THEN `customer_id` stays NULL

### Requirement: Sender kick (best effort)
After the dispatcher enqueues at least one reply, it MAY POST to `whatsapp-sender` with the worker secret (timeout ≤ 2 s); failures are logged only.
