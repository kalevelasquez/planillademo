# Design: whatsapp-bot-2b — pedidos por chat

## Technical Approach
Same shape as 2a: ONE self-verifying migration `supabase/migrations/20261230090000_whatsapp_bot_2b.sql` (Section A catalog, Section B behavior under ZZ001, marker `set_config('wa2b.behavior','ran'|'skipped:<why>')`) plus rollback; pure TS in `supabase/functions/_shared/` with injected deps; thin `index.ts` (unchanged wiring). The flow is a **pure reducer that requests effects** (search, place order, record consent…); a runner executes them through `deps.rpc` and feeds results back as events. Specs: `specs/*/spec.md` of this change.

## Architecture Decisions
| # | Decision | Choice | Rejected | Rationale |
|---|---|---|---|---|
| D1 | Flow storage | `whatsapp_conversations.state.flow` (jsonb, `v:1`) + `state.bot_rev` int; keeps 2a `consent_prompt_at` | new table | State is per conversation, already there; no extra joins |
| D2 | Concurrency | Optimistic CAS: `whatsapp_bot_save_flow(conv, expected_rev, flow)` updates only if `bot_rev` matches; on conflict reload (`whatsapp_bot_get_state`) and re-run the message once, then drop + WARN. Within one batch keep an in-memory `conv → {flow, rev}` map | advisory lock across HTTP calls (impossible via PostgREST) | Two quick messages from the same contact must not fork state |
| D3 | Side-effect order | effects (idempotent) → CAS save → enqueue replies (dedupe `<event>:<wamid>`) | save first | A lost CAS only replays idempotent effects |
| D4 | Expiry | Lazy: on inbound, `now − flow.updated_at > 24h` ⇒ flow treated as absent. No cron, nothing sent | cron sweeper | Spec: silent discard; zero infra |
| D5 | Dispatch priority | (1) opt-out `BAJA/STOP/PARAR/CANCELAR` → 2a record ×2 + clear flow; (2) pending consent question (`flow.step ∈ ask_updates/ask_reminders`, <24h) → SI/NO; (3) active flow: `SALIR` (clear, no consent row), `REINICIAR` (clear items → greeting), `CONFIRMAR` (only `summary`/`final`), else step input; (4) new flow (E3 parse first). Legacy: no flow + 2a `consent_prompt_at` <24h + SI → 2a opt-in (transition only) | SI global | Spec dispatch priority; SI outside a question is plain input |
| D6 | Catalog search | `whatsapp_bot_search_products` INVOKER/STABLE, `SET search_path = public, extensions, pg_temp` (pg_trgm exists since mig 20260320182000; schema may be `public` or `extensions`). Normalization in SQL helper `whatsapp_norm_text(text)` IMMUTABLE: `lower` + `translate` accents/ñ + strip trailing `s` per word (`regexp_replace(x, 's\M', '', 'g')`). Rank `greatest(word_similarity(q, name_n), similarity(q, full_n))` ≥ 0.3 OR `full_n LIKE '%'||q||'%'`; group by store key `md5(lower(name)|caliber|quality)`, `status='active' AND price>0`, `available = sum(floor(available_quantity))` ≥ 1; price = oldest lot with stock (FIFO, "aprox."); top 5 | `unaccent` extension | No new extension (no superuser surprises); `unaccent()` is not IMMUTABLE anyway; small catalogs → seq scan OK |
| D7 | Alternatives | `whatsapp_bot_alternatives(tenant, key, limit 4)`: same first normalized word of name, different key, in stock | trigram again | "Same fruit, other type/caliber" deterministically |
| D8 | Unit (user decision) | Closed list `caja, bolsa, unidad, libra, saco, docena` as CHECK `IN (...)` (no enum type: easier to extend/rollback). `tenants.default_sale_unit text NOT NULL DEFAULT 'unidad'` + `products.sale_unit text NULL` (NULL = tenant default). Group unit = first non-NULL `sale_unit` of the lots in FIFO order, else tenant default, else `unidad`; resolved in the search RPCs (`sale_unit` column is the EFFECTIVE unit). Singular/plural map in TS `whatsappUnits.ts` (bot) mirrored in `src/config/saleUnits.ts` (UI codes + i18n keys). Admin RPCs `get_/set_tenant_sale_unit` (DEFINER, `assert_internal_user` + `coalesce('admin' = ANY(get_auth_roles()), false)`). Product form: preselect default; saving the default stores NULL; edit updates all lots of the same `(tenant, lower(name), caliber, quality)` via `productService.updateSaleUnit` under existing `products_update` RLS | enum type; per-lot unit; store default explicitly | User chose tenant default + override; one unit per product group keeps the bot consistent across lots |
| D9 | Order RPC | `whatsapp_bot_place_order` **DEFINER**, EXECUTE service_role only (calls `store_place_order_internal`, which has no grants). Customer: the conversation's customer (E2); else it reuses ANY single non-deleted customer of the tenant with that normalized phone (not only guests), 2+ => SW008 (bot silent), none => creates a `source='whatsapp'` guest. Locks: conversation -> tenant -> phone -> `store_order:<customer>` (same key as `store_create_order`) before the 3-Pending SG004 cap. E2 option 1 resending the saved address that fails 5..300 stores NULL instead of SG003 | reuse `store_create_guest_order` | Guest RPC resolves the tenant from `store_enabled`, not the WA account; needs conversation idempotency |
| D10 | Idempotency | Table `whatsapp_bot_orders(tenant_id, conversation_id, flow_id uuid, order_id, created_at, PK(conversation_id, flow_id))`; `flow.fid` uuid set at flow start; `pg_advisory_xact_lock(hashtext('wa_bot_order:'||conv))` then lookup ⇒ `existing` | column on orders | Retried CONFIRMAR / CAS replay never creates a 2nd order |
| D11 | delivery_address write | RPC sets `teknergy.web_order_op = order_id` (local), `UPDATE orders SET delivery_address`, resets flag | change `store_place_order_internal` signature | Guard WA005 (mig 20261215100000) blocks Pending-web UPDATEs without the flag; internal fn's signature is asserted by earlier self-tests |
| D12 | Minimal storage | New **status** `'minimal'` in category `utility` (CHECK widened; guard: minimal ⇒ category utility AND customer_id NOT NULL) | new category; separate table | Latest-row-wins keeps working (BAJA/SI after minimal override naturally); append-only preserved |
| D13 | Matrix (one source) | `whatsapp_utility_notice_allowed(level, event_type, payload) → boolean` IMMUTABLE: `opted_in`→true; `opted_out`→false; anything else (minimal, NULL = no row per user decision, unknown) → `event_type='order_status' AND payload->>'order_status' IN ('In Preparation','Cancelled')`. Used by `whatsapp_enqueue_outbound` and `whatsapp_outbox_claim` (CREATE OR REPLACE, same signatures); trigger adds `payload.order_status = NEW.status` | per-site CASE | Spec: no row ⇒ minimal, unknown ⇒ ≤ minimal; legacy outbox rows without `order_status` fail safe (not sent unless opted_in) |
| D14 | Rollback safety | Down script: `UPDATE whatsapp_consents SET status='opted_out' WHERE status='minimal'` (owner), restore 2a CHECK and 2a function bodies | leave minimal rows | 2a treats non-`opted_out` as allowed ⇒ would send ALL notices |

## Data Flow
```
webhook → claim_inbound (2a) → per row: classify → priority D5
  flow absent/expired → parseStoreMessage → 3a lookup | 3b/3c reply → greeting (E1/E2 via whatsapp_bot_context)
  reducer(state, event) → {state', replies[], effects[]}
     effects: search | alternatives | place_order | context | record_consent | lookup_store_order
     runner: rpc(effect) → event → reducer (loop ≤ 3)
  CAS save_flow → enqueue replies (service) → kickSender
order UPDATE status → trigger → enqueue(utility, payload.order_status) → matrix D13
sender claim → consent_ok = matrix(current level, event, payload)
```

## Steps (flow.step)
`search` → `pick` (≤5 options; number 1..n, or new text = new search) → `qty` (int 1..500; > available ⇒ "Solo hay N" + `pick` with [same product capped, …alternatives]) → `more` (SI/text → search; NO → summary) → `summary` (CONFIRMAR) → E1: `ask_name` (2..120) → `ask_address` (5..300) | E2: `confirm_address` (1/2; no saved ⇒ `ask_address`) → `final` (CONFIRMAR ⇒ place_order) → `ask_updates` (asked if utility NULL or minimal) → `ask_reminders` (if marketing NULL) → flow cleared. Consent steps: one re-ask on unclear input, then left unanswered. Max 30 cart lines. `SW001` ⇒ "No alcanza <name>" back to `summary`; `SG004/SG005/SW008` ⇒ fixed apology, flow cleared.

## SQL Interfaces (all `SET search_path`, REVOKE ALL FROM PUBLIC/anon/authenticated/service_role, GRANT service_role unless noted)
- `ALTER TABLE orders ADD COLUMN delivery_address text CHECK (delivery_address IS NULL OR char_length(btrim(delivery_address)) BETWEEN 1 AND 300)`; `products.sale_unit` + `tenants.default_sale_unit` with CHECK `IN ('caja','bolsa','unidad','libra','saco','docena')` (D8); `get_tenant_sale_unit() → text`, `set_tenant_sale_unit(p_unit text) → text` (authenticated; admin check; `22023 invalid_unit`).
- `whatsapp_bot_context(p_tenant_id, p_conversation_id) → jsonb {customer:{id,name,address,status}|null, wa_id, utility, marketing}`.
- `whatsapp_bot_save_flow(p_conversation_id, p_expected_rev int, p_flow jsonb) → boolean` (`length(p_flow::text) <= 16000`); `whatsapp_bot_get_state(p_conversation_id) → jsonb`.
- `whatsapp_bot_search_products(p_tenant_id, p_query text, p_limit int DEFAULT 5) → TABLE(product_key, name, caliber, quality, sale_unit, price, available bigint)`; `whatsapp_bot_alternatives(p_tenant_id, p_product_key, p_limit int DEFAULT 4)` same columns.
- `whatsapp_bot_place_order(p_tenant_id, p_conversation_id, p_flow_id uuid, p_items jsonb, p_name text, p_delivery_address text) → jsonb {result:'created'|'existing', order_id, order_number, total, customer_id}`: conversation must belong to tenant and have wa_id; customer = `conversation.customer_id` (active, not deleted) else the single guest (`source='whatsapp'`, `auth_user_id NULL`, same phone) else INSERT (`source='whatsapp'`, address = p_delivery_address); tenant caps 20/h & 60 open (SG005), 3 Pending per customer (SG004); then internal(…,'whatsapp') ⇒ `Pending/web/seller NULL`; D11; link `conversation.customer_id` if NULL; insert D10.
- `whatsapp_bot_find_store_order(p_tenant_id, p_conversation_id, p_order_number) → jsonb {found}`: `channel='whatsapp'`, `Pending`, customer phone normalized = conversation wa_id; links conversation if NULL. Same reply for foreign/missing (no leak).
- `set_customer_whatsapp_consent`: CREATE OR REPLACE, accepts `minimal` for utility.

## TS Interfaces
```ts
// whatsappKeywords.ts
export type Intent = 'opt_out' | 'opt_in_yes' | 'no' | 'exit' | 'restart' | 'confirm' | 'other';
// whatsappStoreMessage.ts
export function parseStoreMessage(body: string): { kind: 'order'; number: string } | { kind: 'store_no_number' } | null;
// whatsappOrderFlow.ts (pure)
export type Step = 'search'|'pick'|'qty'|'more'|'summary'|'ask_name'|'ask_address'|'confirm_address'|'final'|'ask_updates'|'ask_reminders';
export interface FlowState { v: 1; fid: string; step: Step; updated_at: string; known: boolean; customerName?: string;
  savedAddress?: string; items: CartItem[]; options?: ProductOption[]; selected?: ProductOption; name?: string; address?: string;
  order?: { id: string; number: string }; askUtility: boolean; askMarketing: boolean; retries: number }
export function reduce(s: FlowState | null, e: FlowEvent, now: Date): { state: FlowState | null; replies: string[]; effects: Effect[] };
// whatsappOrderFlowText.ts: Spanish copy (voseo), formatOptions/formatSummary ("aprox.")
// whatsappOrderFlowRunner.ts: runFlow(deps, tenantId, row, prev) — executes effects, CAS, retries
```
Frontend: `ConsentStatus` += `'minimal'` (`whatsappConsentService.ts`, `consentState.ts`, `ProfileWhatsappConsent.tsx` badge + staff option); `getDeliveryAddress(order)` prefers `order.delivery_address` (`ordersTableHelpers.ts`); add `delivery_address` to `ORDER_LIST_SELECT`, `DISPATCH_SELECT`, `getOrderById`; `dispatchFormat.ts` map query + `DispatchPanel.tsx` use the effective address; i18n es/en real English. Units: `src/config/saleUnits.ts` (codes), `src/services/tenantSaleUnitService.ts`, `src/ui/features/settings/components/SaleUnitSection.tsx` (admin, mounted in `SettingsView.tsx`), `AddProductModal.tsx` selector + `productService.createManualProduct` payload `sale_unit` and `updateSaleUnit(productId, unit|null)` (group update), plus the edit entry point in the products list (row action).

## Design Rules (2a prod lessons)
1. No reserved words or 1–2 letter names as identifiers/aliases/plpgsql vars (`on`, `do`, `to`, `in`, `is`, `as`, `or`, `notnull`…): use `v_`/`p_`/`c_` prefixes and ≥3-letter aliases.
2. No regex bounded repetition > 255; use `char_length()` checks.
3. Self-tests: assign a mutating call's result to a variable, assert in a SEPARATE statement.
4. Order fixtures respect `orders_seller_required_chk` (non-Pending ⇒ `seller_id`); create auth.users/user_profiles first.
5. Section A asserts the pg_trgm schema is in each function's search_path.

## Testing Strategy (STRICT TDD, `npx vitest run`)
| Layer | What |
|---|---|
| SQL A | columns/CHECKs (incl. new status CHECK by `pg_constraint`, dropping 2a's auto-named one found by definition), table/PK, signatures, DEFINER only on place_order, search_path, grants, trigger body has `order_status` |
| SQL B (ZZ001) | search: accents/case/plural, top 5, out-of-stock/inactive excluded; alternatives; place_order created/existing/SW001/SG004, Pending web whatsapp seller NULL, delivery_address set, conversation linked; find_store_order own/foreign; matrix ×{opted_in,minimal,opted_out,NULL}×4 statuses at enqueue AND claim (NULL = minimal set); minimal guard; CAS true/false; unit CHECK rejects 'kilo'; effective unit override/default/lots; `set_tenant_sale_unit` admin OK / non-admin 42501 |
| TS pure | keywords, store parser, reducer table tests per step/keyword/expiry, text formatting |
| TS runner/bot | CAS conflict retry, idempotent confirm, D5 priority, legacy SI, opt-out clears flow, no first-contact prompt |
| UI | consent minimal, effective address helper, dispatch/orders rendering, SaleUnitSection (admin only), AddProductModal preselect/NULL-on-default, updateSaleUnit group filter, i18n parity |
**Mandatory before push**: `supabase start` + `supabase db reset` locally; log must show `wa2b.behavior=ran`.

## Migration / Rollout
Additive; inert until edge redeploy. Order: merge (migration → PROD) → deploy `whatsapp-webhook`. Rollback `supabase/rollback/20261230090000_whatsapp_bot_2b.down.sql`: D14 conversion; restore 2a bodies of enqueue/claim/trigger fn/`set_customer_whatsapp_consent` verbatim; drop new RPCs, `whatsapp_bot_orders`, helpers; clear `state.flow/bot_rev`; drop `get_/set_tenant_sale_unit`; keep `orders.delivery_address`, `products.sale_unit`, `tenants.default_sale_unit` (data; commented DROP). Note: after rollback, customers with NO row go back to 2a behavior (all notices). Must run before the 2a down.

## Open Questions
- [x] D8 unit → tenant default + per-product override, closed list (user, 2026-12-16).
- [x] No consent row → minimal (user, 2026-12-16). Unclear consent reply re-asked once; E2 without saved address asks directly; replayed CONFIRMAR = one order (confirmed).
