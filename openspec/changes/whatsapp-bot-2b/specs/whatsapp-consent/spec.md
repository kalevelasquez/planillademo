# Delta for whatsapp-consent (modifies 2a)

How the "minimal" level is stored (without breaking the append-only ledger or the 2a CHECKs) is decided in design. The spec only fixes observable behavior.

## ADDED Requirements

### Requirement: Utility level "minimal"
The `utility` category MUST support a level "minimal" in addition to opted_in (all notices) and opted_out (BAJA). "Minimal" MUST be recorded as a new ledger row (evidence per source, as 2a), MUST NOT count as "all notices", and MUST allow only the notices defined in `whatsapp-order-notifications`. Code that does not know the level (e.g. after a rollback) MUST NOT treat it as permission for all notices. A subject with NO utility row MUST be treated as minimal for notices (In Preparation and Cancelled only); this is an effective level, not a stored row, and question (a) is still asked because it was never answered.

#### Scenario: No row means minimal
- GIVEN a customer with no utility consent rows
- THEN the effective utility level is minimal and only In Preparation and Cancelled notices are allowed
- AND question (a) is still asked at the end of their next chat order (or after a 3a reply)

#### Scenario: Latest row wins with minimal
- GIVEN utility opted_in at t1 and minimal at t2 > t1
- THEN current utility level = minimal

#### Scenario: BAJA overrides minimal
- GIVEN current utility level minimal
- WHEN the customer sends "BAJA"
- THEN current utility = opted_out and marketing = opted_out

#### Scenario: Unknown level is safe
- GIVEN a consumer that does not recognize "minimal"
- THEN it sends no more notices than the minimal set (never the full set)

### Requirement: Re-ask at end of order for minimal customers
A customer whose current utility level is minimal MUST be asked question (a) again at the end of each chat order (after the order-received reply), regardless of the 30-day rule. SI MUST record all notices; NO MUST keep minimal (no extra row required beyond evidence of the answer).

#### Scenario: Upgrade by chat
- GIVEN a minimal customer finishing an order
- WHEN they answer "SI" to question (a)
- THEN current utility = opted_in with evidence = the answer wamid

#### Scenario: Stays minimal
- GIVEN a minimal customer finishing an order
- WHEN they answer "NO"
- THEN current utility stays minimal and question (a) is asked again after their next order

## MODIFIED Requirements

### Requirement: Chat opt-in
The consent questions MUST be asked at the end of the order flow (after the order-received reply in E1/E2, and after the 3a reply in E3), only for questions the customer never answered, and never at first contact. They are asked one at a time:
- (a) Order updates. Copy: asks if the customer wants to receive notices about the order status; reply `SI` = all notices (utility opted_in), `NO` = minimal level.
- (b) Reminders. Copy: asks if the customer wants purchase reminders; reply `SI` = marketing opted_in, `NO` = marketing opted_out (never).
Each answer MUST be recorded with its wamid as evidence and followed by a short confirmation. `SI`/`NO` MUST be valid only when a question is pending (see `whatsapp-inbound-dispatch`). A customer with a prior answer for a category MUST NOT be asked that category again (except the minimal re-ask above). An unclear reply MUST re-ask the same question once and then leave it unanswered.

#### Scenario: New customer, both questions
- GIVEN a customer with no consent rows who just confirmed an order
- WHEN the bot asks (a) and the customer answers "SI", then (b) and they answer "NO"
- THEN utility = opted_in, marketing = opted_out, both with evidence wamids

#### Scenario: Already answered
- GIVEN a customer with utility and marketing answers on file
- WHEN they confirm a new order
- THEN no consent question is sent

#### Scenario: NO to (a)
- WHEN the customer answers "NO" to (a)
- THEN utility level = minimal (not opted_out)

#### Scenario: Marketing needs explicit opt-in
- GIVEN (a) answered SI and (b) never answered
- THEN no marketing opt-in exists (opt-in is never implied)

#### Scenario: Not at first contact
- GIVEN a first message from a customer with no answers
- THEN no consent question is sent until an order is confirmed or a 3a reply is sent
