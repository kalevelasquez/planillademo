# Archive Report: tienda-web-clientes

**Date**: 2026-12-03
**Mode**: hybrid (openspec files + engram)
**Verdict at archive**: PASS WITH WARNINGS, 0 CRITICAL
**Branch**: feat/tienda-web-clientes (main = 09272d7)

## Engram observation IDs (traceability)

| Artifact | Topic key | Observation ID |
|----------|-----------|----------------|
| proposal | sdd/tienda-web-clientes/proposal | #496 |
| spec | sdd/tienda-web-clientes/spec | #499 |
| design | sdd/tienda-web-clientes/design | #507 |
| tasks | sdd/tienda-web-clientes/tasks | #511 |
| apply-progress | sdd/tienda-web-clientes/apply-progress | #514 |
| verify-report | sdd/tienda-web-clientes/verify-report | #572 |

## Specs synced to openspec/specs/

`openspec/specs/` was empty, so no main spec existed. Each delta spec was copied verbatim as the full main spec (per the openspec convention). The change folder keeps its own copies as the audit trail.

| Domain | Action | Source delta |
|--------|--------|--------------|
| auth-claims-hardening | Created | specs/auth-claims-hardening/spec.md |
| customers-guest-visibility | Created | specs/customers-guest-visibility/spec.md |
| product-images | Created | specs/product-images/spec.md |
| public-storefront-routing | Created | specs/public-storefront-routing/spec.md |
| store-customer-accounts | Created | specs/store-customer-accounts/spec.md |
| store-guest-order-api | Created | specs/store-guest-order-api/spec.md |
| store-public-catalog | Created | specs/store-public-catalog/spec.md |
| store-web-orders | Created | specs/store-web-orders/spec.md |
| store-whatsapp-ordering | Created | specs/store-whatsapp-ordering/spec.md |
| store-whatsapp-settings | Created | specs/store-whatsapp-settings/spec.md |
| web-order-approval | Created | specs/web-order-approval/spec.md |

No ADDED/MODIFIED/REMOVED sections were present in the deltas, so no requirement merge was needed and nothing was removed.

**Ambiguity flagged**: `web-order-approval` and `store-web-orders` contain sections titled "Batch E ... (delta)" (WOA-E1..E3 and WOE-01). They were kept verbatim, so the "(delta)" label remains inside the main spec. Clean up the label in a follow-up if desired.

## Archive location

`openspec/changes/tienda-web-clientes/` moved with `git mv` to `openspec/changes/archive/2026-12-03-tienda-web-clientes/`. The archive holds proposal, exploration, explore-whatsapp, design, specs/ (11 deltas), tasks.md and verify-report.md.

## Task state

`tasks.md` has no unchecked `- [ ]` items. The 9 manual tasks flagged as W3 were marked in commit 09272d7.

## Follow-ups (not blockers)

1. W1: apply-progress (#514) has no TDD Cycle Evidence table. Per-task RED->GREEN evidence lives in tasks.md notes.
2. W4: vendedor/supervisor paths (own-seller visibility of web Pending, approval permissions `pedidos.can_approve`) are untested in production; no such users exist yet.
3. The 3 report RPCs (`get_report_sellers/products/customers`) still count Pending as sales.
4. 23 pre-existing eslint issues in touched files.
5. No coverage tool installed (`@vitest/coverage-v8` missing).
6. `.env.example` needs `VITE_TURNSTILE_SITE_KEY=`, to be added manually by the user.
7. Real commercial contact data pending: fill `src/config/brand.ts` CONTACT and set `IS_PLACEHOLDER=false`.
8. Optional: cache the store WhatsApp lookup (2-3 small RPCs per landing load).
9. Accepted deviations: E-D12 (no order number at tenant ceiling), WhatsApp opens in same tab, store WhatsApp number validated on save only.

## Test state at archive (from verify-report)

vitest 1322 passed / 1 failed (accepted baseline `excelUtils` "Manzana", predates the change) / 0 skipped. tsc clean. Build not run (project rule).
