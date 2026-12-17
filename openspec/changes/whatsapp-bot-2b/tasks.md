# Tasks: whatsapp-bot-2b — pedidos por chat

Conventions for every batch: STRICT TDD (RED test first, run it and see it fail, then GREEN). Runner `npx vitest run <file>`; types `npx tsc --noEmit -p tsconfig.app.json`. Shell: rg/fd/bat/eza only. Never build, never push, never commit unless the orchestrator says so. Accepted pre-existing failure: `src/utils/excelUtils.test.ts` "Manzana". Spec paths are relative to `openspec/changes/whatsapp-bot-2b/specs/`; "design Dn" = `design.md` decision n; "Rule n" = Design Rules (2a prod lessons).

## Batch map (parallelization)

| Batch | Area | Depends on | Parallel with |
|---|---|---|---|
| B0 | baseline | – | – |
| B1 | SQL (schema, units, consent level, matrix, rollback part 1) | B0 | B5–B8, B10–B13 |
| B2 | SQL (RPCs, Section B behavior, rollback part 2, marker) | B1 | TS/UI |
| B3 | SQL LOCAL GATE (supabase start + db reset) | B2 | TS/UI |
| B4 | SQL blind review | B3 | TS/UI |
| B5 | TS pure: keywords, store parser, units | B0 | B1.., UI |
| B6 | TS pure: flow reducer + text | B5 | SQL, UI |
| B7 | TS: runner + deps + CAS | B6 | SQL, UI |
| B8 | TS: catalog/order RPC client, consent minimal + notice matrix in sender/outbox | B0 (contract from design) | SQL, UI |
| B9 | TS: webhook/bot integration (D5 priority, E3, legacy SI) | B5, B6, B7, B8 | UI |
| B10 | UI: delivery address (orders, detail, dispatch) | B0 | everything |
| B11 | UI: consent minimal (service, state, profile) | B0 | everything |
| B12 | UI: units config + Configuración section | B0 | everything |
| B13 | UI: product form unit selector + group update | B12 (saleUnits.ts) | SQL, TS |
| B14 | i18n parity audit es/en | B10–B13 | – |
| B15 | Final: full suite, runbook, deploy notes | all | – |

SQL batches (B1–B4) touch only `supabase/migrations`, `supabase/rollback`. TS batches (B5–B9) touch only `supabase/functions/**`. UI batches (B10–B14) touch `src/**` and `public/locales/**`. These three groups share no files and can run in parallel; B3 (local DB) and B15 are the only hard gates before push. Note: B13 must run after B12 (it imports `src/config/saleUnits.ts`); B10 and B11 both edit `public/locales/*/*.json` and `orderService.ts`/`whatsappConsentService.ts` respectively: run B10/B11/B12 sequentially or have each touch distinct JSON subtrees and rebase.

---

## B0 — Baseline (verify only)
- [x] 0.1 Run `npx vitest run` on current branch; record failures (expect only the accepted `excelUtils` "Manzana"). Files: none. Acceptance: report counts. Test-first: n/a.
- [x] 0.2 Run `npx tsc --noEmit -p tsconfig.app.json`; expect clean. Acceptance: report.
- [x] 0.3 Confirm `supabase/migrations/20261229090000_whatsapp_bot_2a.sql` is the latest migration (so `20261230090000` sorts after) and `supabase/rollback/` convention. Report if a newer migration exists.
- [x] 0.4 Read 2a sources the new work extends and list their exported signatures in the report: `whatsappBot.ts`, `whatsappKeywords.ts`, `whatsappSender.ts`, `whatsappOutbox.ts`, `supabase/functions/whatsapp-webhook/index.ts`.

---

## B1 — SQL: schema, units, consent level, notice matrix (RED first) [SQL]
Files: `supabase/migrations/20261230090000_whatsapp_bot_2b.sql` (new), `supabase/rollback/20261230090000_whatsapp_bot_2b.down.sql` (new).
Follow the 2a migration structure (read `20261229090000_whatsapp_bot_2a.sql` first): Section A catalog self-tests as a DO block, Section B behavior self-tests under ZZ001 guard with `set_config('wa2b.behavior', 'ran'|'skipped:<why>', ...)`. Design Rules 1–5 apply to every line.

- [x] 1.1 RED: author **Section A self-tests first** (migration file contains only Section A asserts; they must fail against the pre-2b catalog): `orders.delivery_address` + CHECK 1..300 (spec order-delivery-address "Per-order delivery address column"/"Legacy orders"); `products.sale_unit` NULL + `tenants.default_sale_unit NOT NULL DEFAULT 'unidad'` with CHECK `IN ('caja','bolsa','unidad','libra','saco','docena')` (product-sale-unit "Closed list of units"/"Invalid unit"/"Legacy products"); widened consent status CHECK found **by definition** via `pg_constraint` (not by name), plus guard minimal ⇒ category utility AND customer_id NOT NULL (whatsapp-consent "Utility level minimal"); `whatsapp_utility_notice_allowed(text,text,jsonb)` exists, IMMUTABLE; `get_tenant_sale_unit`/`set_tenant_sale_unit` exist (authenticated, search_path set); enqueue/claim/trigger function bodies reference the matrix / `order_status`. Test-first note: run the file in the local DB is only possible at B3, so RED here = the self-test text is written and reviewed against the 2a catalog before implementation.
- [x] 1.2 GREEN schema: `ALTER TABLE orders ADD COLUMN delivery_address`; `products.sale_unit`; `tenants.default_sale_unit` (design D8, SQL Interfaces). Constraint names explicit. No enum types.
- [x] 1.3 GREEN consent: drop 2a status CHECK **looked up by definition** (loop over `pg_constraint` where definition mentions the status list), recreate widened with `'minimal'` + utility/customer guard (D12). `CREATE OR REPLACE set_customer_whatsapp_consent` accepting `minimal` for utility only (verbatim 2a body + the change; same signature/grants).
- [x] 1.4 GREEN matrix (D13): `whatsapp_utility_notice_allowed` IMMUTABLE (opted_in→true; opted_out→false; else only `order_status` events with `payload->>'order_status' IN ('In Preparation','Cancelled')`); `CREATE OR REPLACE` `whatsapp_enqueue_outbound` and `whatsapp_outbox_claim` (same signatures) using it; order-status trigger function adds `payload.order_status = NEW.status`. Satisfies whatsapp-order-notifications "Minimal skips Approved and Delivered", "Minimal still gets Cancelled", "No consent row behaves as minimal", "BAJA", "Level downgraded before send", "Minimal at send time". Legacy outbox rows without `order_status` fail safe.
- [x] 1.5 GREEN units RPCs (D8): `get_tenant_sale_unit()` and `set_tenant_sale_unit(p_unit)` DEFINER, `assert_internal_user` + admin role via `coalesce('admin' = ANY(get_auth_roles()), false)`, raise `22023 invalid_unit`, REVOKE ALL FROM PUBLIC/anon, GRANT authenticated. Satisfies product-sale-unit "Admin changes the default"/"Non-admin".
- [x] 1.6 Rollback part 1 in the down file (design D14, Migration/Rollout): convert `minimal` rows to `opted_out` (as owner, before restoring CHECK), restore 2a CHECK, restore 2a bodies of enqueue/claim/trigger fn/`set_customer_whatsapp_consent` verbatim, drop matrix fn and unit RPCs; keep data columns (commented DROPs). Header comment: must run before the 2a down.
- [x] 1.7 Static review pass over the file against Design Rules 1–5 (rg for reserved identifiers `\b(on|do|to|in|is|as|or)\b` used as aliases/vars, `\{\d{3,}` regex bounds, self-test same-statement snapshots). Fix findings.

---

## B2 — SQL: bot RPCs, flow state, idempotency, Section B behavior (RED first) [SQL]
Files: same migration + rollback. Depends on B1.

- [x] 2.1 RED: extend **Section A** with signatures/grants/search_path/DEFINER for: `whatsapp_norm_text`, `whatsapp_bot_context`, `whatsapp_bot_save_flow`, `whatsapp_bot_get_state`, `whatsapp_bot_search_products`, `whatsapp_bot_alternatives`, `whatsapp_bot_place_order` (only DEFINER one), `whatsapp_bot_find_store_order`, table `whatsapp_bot_orders` PK `(conversation_id, flow_id)`; each bot RPC: EXECUTE only to service_role; search funcs' search_path contains the pg_trgm schema (Rule 5). Written before implementations.
- [x] 2.2 RED: author **Section B behavior tests first** (ZZ001, results assigned to variables then asserted in separate statements — Rule 3; fixtures create `auth.users`/`user_profiles` first and give non-Pending orders a `seller_id` — Rule 4). Cases: search accents/case/plural, top 5, out-of-stock/inactive excluded, FIFO price (whatsapp-chat-ordering "Five options"/"No match"); alternatives same first word; effective unit override/tenant default/first-lot (chat-ordering "Unit from product override"/"Unit from tenant default", product-sale-unit "Effective unit"/"Override wins"); place_order created/existing/SW001/SG004, Pending+web+whatsapp+seller NULL, delivery_address set, conversation linked ("New customer order", "Oversold meanwhile", "Idempotent confirm", order-delivery-address "E2 option 2"); find_store_order own/foreign/guest ("3a received", "3a guest order", "3b foreign order"); matrix ×{opted_in, minimal, opted_out, NULL}×4 statuses at enqueue AND claim; minimal guard rejects non-utility; CAS save true/false; unit CHECK rejects 'kilo'; `set_tenant_sale_unit` admin ok / non-admin 42501; ambiguous phone → context reports no single customer (inbound-dispatch "Ambiguous phone").
- [x] 2.3 GREEN helpers: `whatsapp_norm_text` IMMUTABLE (lower + translate accents/ñ + strip trailing `s` per word using `regexp_replace(x, 's\M', '', 'g')`); `whatsapp_bot_context` (customer exactly-one rule, wa_id, utility, marketing levels where no row = NULL → treated as minimal by TS).
- [x] 2.4 GREEN flow state: `whatsapp_bot_save_flow` (CAS on `state.bot_rev`, `length(p_flow::text) <= 16000`), `whatsapp_bot_get_state` (D1, D2).
- [x] 2.5 GREEN catalog: `whatsapp_bot_search_products` (INVOKER, STABLE, `SET search_path = public, extensions, pg_temp`, ranking ≥ 0.3 or LIKE, group by `md5(lower(name)|caliber|quality)`, `available = sum(floor(available_quantity))` ≥ 1, FIFO price, effective unit) and `whatsapp_bot_alternatives` (D6, D7, D8).
- [x] 2.6 GREEN order: table `whatsapp_bot_orders`; `whatsapp_bot_place_order` DEFINER with advisory lock + idempotency lookup, customer resolution (conversation customer → single guest by phone → insert source 'whatsapp'), caps 20/h, 60 open (SG005), 3 Pending/customer (SG004), `store_place_order_internal(...,'whatsapp')`, **WA005 guard**: set `teknergy.web_order_op = order_id` local, UPDATE `delivery_address`, reset flag (D9–D11); link conversation. `whatsapp_bot_find_store_order` (normalized phone = wa_id; same reply for foreign/missing).
- [x] 2.7 GREEN marker: end of Section B sets `wa2b.behavior='ran'` (or `skipped:<why>`) and `RAISE NOTICE 'wa2b.behavior=%'`; REVOKE ALL FROM PUBLIC/anon/authenticated/service_role then GRANT service_role per design.
- [x] 2.8 Rollback part 2: drop new RPCs, `whatsapp_bot_orders`, helpers; clear `state.flow`/`bot_rev` from `whatsapp_conversations.state`; keep data columns. Static review pass (Design Rules 1–5) as in 1.7.

---

## B3 — SQL LOCAL GATE (hard gate before any push) [SQL]
- [x] 3.1 Start a LOCAL Postgres: `supabase start` then `supabase db reset` (all migrations incl. 2b run from scratch). If the Supabase CLI is unavailable, use a docker `postgres` image with the supabase extensions/roles bootstrapped (auth schema stub, `pg_trgm`). Redirect output to a scratchpad file and Read it.
- [x] 3.2 Confirm the log shows `wa2b.behavior=ran` (not `skipped:*`). Also confirm no earlier migration regressed.
- [x] 3.3 Run the rollback file against the migrated DB (then re-apply the migration) to prove the down script executes and the up is repeatable on a clean reset.
- [x] 3.4 If any failure: fix in the migration (and rollback) and re-run from 3.1. **If local Postgres cannot be started, STOP and report to the orchestrator. Do NOT skip, mark done, or substitute static review.** Acceptance: log excerpt with `wa2b.behavior=ran` attached to the report.

## B4 — SQL blind review (B1R) [SQL, read-only unless fixes]
Reviewer receives only the migration + rollback + design, not the author's reasoning.
- [ ] 4.1 Reserved identifiers / 1–2 letter names as aliases or plpgsql vars (Rule 1).
- [ ] 4.2 Regex bounded repetitions > 255 (Rule 2); lengths via `char_length()`.
- [ ] 4.3 Same-statement snapshot bugs in self-tests (Rule 3).
- [ ] 4.4 `orders_seller_required_chk` fixtures and auth.users/user_profiles creation order (Rule 4).
- [ ] 4.5 WA005 `web_order_op` guard handling in `whatsapp_bot_place_order` (flag set local, reset after, delivery_address update only for that order).
- [ ] 4.6 Constraint lookup by definition (not by auto-generated name) in drop/restore of the status CHECK; both in up and down.
- [ ] 4.7 Grants/search_path/DEFINER inventory vs design SQL Interfaces; matrix applied identically at enqueue and claim; D14 rollback safety. Any finding → fix + re-run B3.

---

## B5 — TS pure: keywords, store parser, units [TS]
Files: `supabase/functions/_shared/whatsappKeywords.ts` (+test), `whatsappStoreMessage.ts` (+test, new), `whatsappUnits.ts` (+test, new).
- [x] 5.1 RED→GREEN `classify` extended: `Intent = 'opt_out'|'opt_in_yes'|'no'|'exit'|'restart'|'confirm'|'other'`; `BAJA/STOP/PARAR/CANCELAR` opt-out; `SALIR`→exit; `REINICIAR`→restart; `CONFIRMAR`→confirm; accent/case/punctuation tolerant. Specs: chat-ordering "Keywords inside the flow", "SALIR discards", "REINICIAR", "CANCELAR stays opt-out"; inbound-dispatch "SALIR is not an opt-out". Existing 2a keyword tests must stay green.
- [x] 5.2 RED→GREEN `parseStoreMessage(body)`: `Pedido: N` variants → `{kind:'order', number}`; "Pedido"/no number → `{kind:'store_no_number'}`; otherwise null. Specs: "3a received", "3c no number". Fuzz: extra spaces, `#`, lowercase, trailing text.
- [x] 5.3 RED→GREEN `whatsappUnits.ts`: closed list, singular/plural and quantity phrasing for `caja, bolsa, unidad, libra, saco, docena` (e.g. 1 caja / 3 cajas / 2 libras / 1 docena); unknown ⇒ `unidad`. Spec: chat-ordering "Unit from product override"/"Unit from tenant default". Mirror list order with design D8 (UI mirror comes in B12).
- [x] 5.4 Type check + run the three test files + whole `_shared` suite for regressions.

## B6 — TS pure: flow reducer and Spanish copy [TS]
Files: `supabase/functions/_shared/whatsappOrderFlow.ts` (+test), `whatsappOrderFlowText.ts` (+test), new.
- [x] 6.1 RED: table tests for `reduce(state, event, now)` types (`FlowState`, `Step`, `FlowEvent`, `Effect`) from design TS Interfaces; step happy path E1 (`search→pick→qty→more→summary→ask_name→ask_address→final`) and E2 (`…summary→confirm_address→final`). Specs: "Five options", "Two-step confirmation", "Greeting by name", "Saved address", "Another address".
- [x] 6.2 RED→GREEN pick/qty/more: invalid option re-asks; number 1..n; new text = new search ("Invalid option", "No match"); qty int 1..500; > available ⇒ "Solo hay N" + options capped + alternatives ("Stock shortage"); "Algo más" SI/NO; max 30 lines; unit-aware text.
- [x] 6.3 RED→GREEN summary/name/address: CONFIRMAR only in `summary`/`final`; name 2..120 ("Empty name"), address 5..300; REINICIAR clears items → greeting; SALIR clears with no consent row; E2 with no saved address asks directly.
- [x] 6.4 RED→GREEN expiry and errors: `now − updated_at > 24h` ⇒ flow treated absent (D4, "Abandoned flow"); `SW001` ⇒ "No alcanza <name>" back to `summary` ("Oversold meanwhile"); `SG004/SG005/SW008` ⇒ fixed apology, flow cleared.
- [x] 6.5 RED→GREEN consent steps: after order `ask_updates` (if utility NULL or minimal) then `ask_reminders` (if marketing NULL); SI/NO mapping (a: SI=opted_in, NO=minimal; b: SI=opt-in marketing, NO=opted_out); one re-ask on unclear, then left unanswered; emits `record_consent` effects. Specs: whatsapp-consent "New customer, both questions", "Already answered", "NO to (a)", "Marketing needs explicit opt-in", "Upgrade by chat", "Stays minimal".
- [x] 6.6 `whatsappOrderFlowText.ts`: Spanish voseo copy, `formatOptions`, `formatSummary` with "aprox." prices and units, greeting E1/E2. Tests assert key phrases and ≤ WhatsApp message length (< 4096).

## B7 — TS runner, deps, CAS [TS]
Files: `supabase/functions/_shared/whatsappOrderFlowRunner.ts` (+test, new); extend deps types in `whatsappBot.ts` only if needed.
- [x] 7.1 RED: runner tests with a fake `deps.rpc`: effect execution loop (≤ 3 effect→event cycles) for `search | alternatives | place_order | context | record_consent | lookup_store_order`.
- [x] 7.2 RED→GREEN CAS: `whatsapp_bot_save_flow(conv, expected_rev, flow)` false ⇒ reload via `whatsapp_bot_get_state`, re-run the message once, then drop + WARN (D2); in-memory `conv → {flow, rev}` map within a batch (two quick messages same contact do not fork).
- [x] 7.3 RED→GREEN order of side effects (D3): effects → CAS save → enqueue replies deduped by `<event>:<wamid>`; lost CAS replays only idempotent effects.
- [x] 7.4 RED→GREEN idempotent confirm: replayed CONFIRMAR with same `fid` ⇒ `existing` result ⇒ one order, same reply ("Idempotent confirm").
- [x] 7.5 Error handling: RPC failure on an effect ⇒ safe generic reply, flow untouched, WARN log; no throw escaping to the webhook.

## B8 — TS: catalog/order client, consent minimal, notice matrix in sender [TS]
Files: `whatsappBot.ts`/`whatsappOutbox.ts`/`whatsappSender.ts` (+ tests), new thin client module if cleaner (e.g. `whatsappOrderApi.ts`).
- [x] 8.1 RED→GREEN typed wrappers over `deps.rpc` for `whatsapp_bot_search_products`, `_alternatives`, `_place_order`, `_find_store_order`, `_context`, `_get_state`, `_save_flow`; map SQL row shapes to `ProductOption`/`CartItem`; map SQLSTATEs (`SW001`, `SG004`, `SG005`, `SW008`) to typed errors.
- [x] 8.2 RED→GREEN TS mirror of matrix `noticeAllowed(level, eventType, payload)` (NULL/unknown/minimal ⇒ only In Preparation + Cancelled; opted_in all; opted_out none) used by the sender at claim/send time; tests ×{opted_in, minimal, opted_out, null, 'unknown'} × 4 statuses. Specs: order-notifications "Level downgraded before send", "Minimal at send time", "Customer opted out", "No consent row behaves as minimal".
- [x] 8.3 RED→GREEN `whatsappOutbox.ts`/`whatsappSender.ts`: treat `minimal` safely; skip reason logged (no PII); integration test file `whatsappSender.integration.test.ts` updated.
- [x] 8.4 Remove the 2a first-contact consent prompt send path from the bot while keeping `consent_prompt_at` readable for the legacy-SI case (spec chat-ordering "No unsolicited prompt on first contact", "First message"). Update 2a tests that asserted the prompt.

## B9 — TS: webhook/bot integration [TS]
Files: `supabase/functions/_shared/whatsappBot.ts` (+test), `supabase/functions/whatsapp-webhook/index.ts` (wiring only), `whatsappWebhook*.ts` if needed. Depends on B5–B8.
- [x] 9.1 RED→GREEN dispatch priority D5: (1) opt-out ×2 records + clear flow ("Opt-out inside a flow"); (2) pending consent question SI/NO ("SI during the flow", "SI without pending question" = plain input); (3) active flow SALIR/REINICIAR/CONFIRMAR/step input; (4) new flow.
- [x] 9.2 RED→GREEN legacy 2a: no flow + `consent_prompt_at` < 24h + SI ⇒ 2a opt-in only (transition).
- [x] 9.3 RED→GREEN E3 lookup before new flow: `parseStoreMessage` → 3a "pedido recibido" (incl. guest order), 3b not found/foreign → greeting E1/E2 (same reply, no leak), 3c no number → greeting.
- [x] 9.4 RED→GREEN customer matching: single customer ⇒ E2 greeting by name; zero ⇒ E1; two or more ⇒ bot stays silent, no state written (inbound-dispatch "Ambiguous phone", chat-ordering "Ambiguous phone"); link conversation after E1 ("Link after E1").
- [x] 9.5 End-to-end bot test with fake deps: E1 full conversation to order + consent questions; E2; abandoned flow after 24h; CAS conflict mid-conversation.
- [x] 9.6 `index.ts` stays thin (same wiring as 2a plus any new deps). Run `deno check`-equivalent via vitest import tests; no build.

---

## B10 — UI: delivery address (orders list, detail, dispatch) [UI]
Files: `src/services/orderService.ts` (+tests), `src/ui/features/orders/list/ordersTableHelpers.ts` (+test), `src/ui/features/dispatch/dispatchFormat.ts` (+test), `src/ui/features/dispatch/panel/DispatchPanel.tsx` (+test), orders row/detail components, `public/locales/{es,en}/*.json` if new strings.
- [x] 10.1 RED→GREEN `getDeliveryAddress(order)` prefers `order.delivery_address`, else customer address, else empty (order-delivery-address "Own address wins"/"Fallback"/"Neither"; orders-list "Order address wins"/"Fallback to customer address").
- [x] 10.2 RED→GREEN add `delivery_address` to `ORDER_LIST_SELECT`, `DISPATCH_SELECT`, `getOrderById`; types updated (`src/types`). Service tests assert the select string.
- [x] 10.3 RED→GREEN orders list row and expandable detail show the effective address ("Expansion shows the order address").
- [x] 10.4 RED→GREEN `dispatchFormat.ts` maps query + `DispatchPanel.tsx` use the effective address ("Maps link", "Order address used", "Customer address fallback", "Missing data").
- [x] 10.5 Any new copy es + real English (ratchet `enLocalePlaceholders.test.ts`).

## B11 — UI: consent minimal [UI]
Files: `src/services/whatsappConsentService.ts` (+test), `src/ui/features/customers/profile/consentState.ts` (+test), `ProfileWhatsappConsent.tsx` (+test), locales.
- [x] 11.1 RED→GREEN `ConsentStatus` += `'minimal'`; service accepts/returns it; unknown status maps safely (consent spec "Unknown level is safe").
- [x] 11.2 RED→GREEN `consentState.ts`: no row ⇒ presented as minimal; minimal badge distinct from opted_in/opted_out ("No row means minimal", "Latest row wins with minimal", "BAJA overrides minimal").
- [x] 11.3 RED→GREEN `ProfileWhatsappConsent.tsx`: badge + staff option to move minimal → all (existing 2a staff UI; "Upgrade by chat" counterpart for staff). Test with i18nMock keys.
- [x] 11.4 i18n es/en real English for new keys.

## B12 — UI: sale unit config + Configuración section [UI]
Files: `src/config/saleUnits.ts` (+test, new), `src/services/tenantSaleUnitService.ts` (+test, new), `src/ui/features/settings/components/SaleUnitSection.tsx` (+test, new), `SettingsView.tsx` (+test), locales.
- [x] 12.1 RED→GREEN `saleUnits.ts`: `SALE_UNITS` codes in the same order as SQL CHECK and bot `whatsappUnits.ts`, i18n key helper, `DEFAULT_SALE_UNIT='unidad'`; test asserting the list equals `['caja','bolsa','unidad','libra','saco','docena']`.
- [x] 12.2 RED→GREEN `tenantSaleUnitService`: `getTenantSaleUnit()`/`setTenantSaleUnit(unit)` via `get_/set_tenant_sale_unit`; error mapping (`22023`, 42501).
- [x] 12.3 RED→GREEN `SaleUnitSection`: select of units, save, success/error banner; rendered only for admin ("Admin changes the default", "Non-admin" read-only/hidden).
- [x] 12.4 Mount in `SettingsView.tsx`; update its test. i18n es/en.

## B13 — UI: product form unit selector + group update [UI]
Files: `src/ui/features/products/components/AddProductModal.tsx` (+tests), `src/services/productService.ts` (+tests), products list row action, locales. Depends on B12.
- [x] 13.1 RED→GREEN selector preselected to the tenant default on create; saving the default stores `sale_unit = NULL` ("Create with default"); another unit stored ("Create with another unit"). `createManualProduct` payload includes `sale_unit`.
- [x] 13.2 RED→GREEN `productService.updateSaleUnit(productId, unit|null)`: updates all lots matching `(tenant, lower(name), caliber, quality)`; test asserts the filter composition ("Edit applies to all lots").
- [x] 13.3 RED→GREEN edit entry point in the products list (row action) opening the same selector; effective unit shown in edit.
- [x] 13.4 i18n es/en (unit labels singular/plural as needed).

## B14 — i18n audit [UI]
- [x] 14.1 Diff es/en key sets for every locale file touched in B10–B13; parity test (existing or add) passes; zero new `[EN]` placeholders (`src/config/enLocalePlaceholders.test.ts`).
- [x] 14.2 Grep (rg) for hardcoded Spanish strings in new components; move to keys.

---

## B15 — Final: verification, runbook, deploy notes
- [x] 15.1 Full `npx vitest run` (only accepted failure: `excelUtils` "Manzana") and `npx tsc --noEmit -p tsconfig.app.json` clean. Do not build.
- [x] 15.2 Update `supabase/runbooks/whatsapp-bot.md`: add a **2b** section (flow overview, keywords, expiry 24h, consent matrix incl. "no row = minimal", unit config, env/secrets unchanged, how to read `wa2b.behavior` in the migration log) and the two gotchas discovered 2026-12-16: (a) the WABA must be subscribed via `POST /{waba-id}/subscribed_apps` for real inbound messages to reach the webhook; (b) a phone number duplicated across two customers makes the bot stay silent (ambiguous match) — fix by merging/removing the duplicate.
- [x] 15.3 Deploy-order note in the runbook and PR description: merging to main applies the migration to PROD (B3 gate must be done); the new migration is additive and inert for the old edge code **except** the matrix change (no row ⇒ minimal), so **redeploy `whatsapp-webhook` and `whatsapp-sender` immediately after the migration**. Rollback: run the 2b down before the 2a down; rollback consequence (NULL consent rows return to 2a behavior = all notices) documented.
- [x] 15.4 Confirm no `.env*` touched, the PDF `Rediseño del sistema - PedidosWA.pdf` is not staged, stale `openspec/changes/whatsapp-bot/` untouched. Report final status to the orchestrator (no commit/push).
