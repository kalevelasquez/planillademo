# Archive Report: rediseno-r2-pedidos

**Change**: rediseno-r2-pedidos (Rediseño R2a — Pantalla Pedidos)
**Archived**: 2026-12-15
**Archived to**: `openspec/changes/archive/2026-12-15-rediseno-r2-pedidos/`
**Artifact store**: hybrid (openspec files + engram `sdd/rediseno-r2-pedidos/*`, project `planillademo`)
**Commits**: 3f31690 (feat R2a), e373487 (docs openspec), e2ec762 (extra tests)

## Verification Gate

- Verify verdict: **PASS WITH WARNINGS**
- CRITICAL issues: **none** (gate passed)
- Warnings (closed post-verify with tests only): single-expansion test added; count-refresh value assertion added.
- Suggestions carried forward (not blocking): DashboardView.tsx:189 "Pedidos Pendientes" label; items embed tenant filter relies on RLS; unused i18n keys; [EN] placeholder debt in other namespaces (2171, ratchet allowlist); ESLint not re-run in verify.

## Task Status

- 32 of 33 tasks complete.
- **5.8 Manual browser QA: pending human QA.** Archived by user decision on 2026-12-15 (explicitly authorized by the user). Not a verification failure. The checklist remains in `tasks.md` in this folder for later execution.

## Specs Synced

| Domain | Action | Details |
|--------|--------|---------|
| admin-orders-list | Created (new full spec) | Copied from delta. 11 requirements: Header and status tabs, Ordering and pagination, Search, Filters, Availability, Row columns and waiting time, Expandable row, Row actions menu, Bulk approve, Mobile layout, Labels and i18n. |
| admin-shell-navigation | Updated | MODIFIED: Nav coverage (no route lost) (`/pedidos/web` removed from flow routes, now redirects to `/pedidos`). ADDED: Legacy `/pedidos/web` redirect (2 scenarios). |
| ui-primitives | Updated | MODIFIED: StatusBadge (Pending label "Por aprobar"/"To approve", +English scenario). ADDED: Tabs, RowActionsMenu, Checkbox. |
| web-order-approval | Updated | MODIFIED: Visibilidad de Pending web (pestaña Por aprobar), Notificaciones al equipo (bell routes to `/pedidos` Por aprobar). ADDED: Bandeja integrada en Pedidos, Aprobación masiva. |

Totals: 1 domain created (11 requirements), 3 domains updated. Across the updated domains: 4 requirements MODIFIED, 6 ADDED, 0 REMOVED.

Note: the change also contained `admin-shell-navigation` in addition to the three domains named in the orchestrator brief. It was synced the same way.

## Source of Truth Updated

- `openspec/specs/admin-orders-list/spec.md` (new)
- `openspec/specs/admin-shell-navigation/spec.md`
- `openspec/specs/ui-primitives/spec.md`
- `openspec/specs/web-order-approval/spec.md`

## Archive Contents

- proposal.md (engram #692)
- specs/ (admin-orders-list, admin-shell-navigation, ui-primitives, web-order-approval) (engram #693)
- design.md (engram #694)
- tasks.md, 32/33 complete (engram #695)
- verify-report.md, PASS WITH WARNINGS (engram #700)
- apply-progress.md, exploration.md (no engram IDs recorded in this run)
- archive-report.md (this file)

## Risks and Follow-ups

- **Stale language in an untouched delta**: `web-order-approval` "Batch E" requirements (WOA-E1 chip, WOA-E2 aviso, WOA-E3 and scenario "Visibilidad own") still say "bandeja" / "bandeja de pedidos web". The R2 delta did not modify them, so they were left as-is for fidelity. Wording should be aligned in a follow-up change.
- **Pending human QA (5.8)**: real-viewport, keyboard, and es/en checks are not yet confirmed by a human.
- **Later change touches the same domains**: `openspec/changes/rediseno-r2b-asignar-vendedor` (active, not archived) has deltas written against R2's text (admin-orders-list, web-order-approval). It was NOT modified. Its deltas must be re-checked against the now-synced main specs before it is archived.
- `listPendingWebOrders` RPC was left in the DB (no migration in R2); removal is a separate follow-up.

## SDD Cycle Complete

The change was planned, implemented, verified (PASS WITH WARNINGS, no CRITICAL), and archived. Manual QA 5.8 is carried forward as a known pending item.
