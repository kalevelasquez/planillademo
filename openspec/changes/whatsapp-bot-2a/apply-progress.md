# Apply progress: whatsapp-bot-2a

## Batch 1 — Migration + rollback (DONE, authored only; no SQL executed)
Files:
- `supabase/migrations/20261229090000_whatsapp_bot_2a.sql`
- `supabase/rollback/20261229090000_whatsapp_bot_2a.down.sql`

Tasks 1.1–1.8 checked. TDD (SQL): Section A (catalog) + Section B (ZZ001 behavior) cover every DB-layer spec scenario; traced by hand, not executed (no DB). Marker `set_config('wa2a.behavior', 'ran' | 'skipped: service_role=.. rls=.. users=..')`.

Scenario coverage (Section B labels):
- consent: append-only UPDATE/DELETE 42501 (C4 service_role, R6 authenticated); evidence per source / opt-in needs customer / CHECKs 23514 (X1–X7, C3d); latest wins (C1); wa_id-only opt-out applies to matched customer + newer opt-in wins (C2, C2b); BAJA unmatched → 2 rows by wa_id (C3b); record idempotent per wamid (C3); staff RPC other tenant fails, note, permission, store customer (U1–U5).
- outbox: marketing w/o opt-in → no_consent 0 rows (E1); utility opted_out (E2, E2b); disabled precedence (E5); 8-arg compat (E6); duplicate (E6b); claim template/consent_ok (K1, K1b); opt-out while queued → consent_ok false (K2); finish cancelled (K3).
- templates: invalid name 23514 (Y1, U8); allowlist/category/language/empty (Y2–Y5, U8c); unique per event (Y7); non-admin denied (U7); list per tenant (U9).
- order notifications: approve → 1 row with body/vars/order/customer/recipient from conversation (T1); replay dedupe + labels (T2); tienda (T3); disabled (T4); opted_out (T5); forced enqueue failure keeps UPDATE (T6); no recipient (T7).
- inbound dispatch: claim only tenant text inbound (I1, I3); unique match links (I1); ambiguous phone NULL (I2); retry 0 rows (I4); caps (I5, I6); mark_prompted (I7).
- RLS/EXECUTE: R1–R9.

Open questions resolved: clientes verb = `edit`; `tenants.name` confirmed. Deviations recorded in design.md ("Deviations (apply, Batch 1)") incl. FINAL SQL signatures for TS batches.

## Next
- Batch 1R: blind judgment-day review of the migration (grants, DEFINER search_path, trigger never aborts, rollback fidelity).
- Then Batch 2 (pure TS).
