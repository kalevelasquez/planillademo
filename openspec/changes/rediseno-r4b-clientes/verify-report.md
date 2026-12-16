## Verification Report

**Change**: rediseno-r4b-clientes
**Version**: spec admin-customers-list (ACL-01..12)
**Mode**: Strict TDD (hybrid store)

### Completeness
| Metric | Value |
|--------|-------|
| Tasks total | 36 (Batches 0-7) |
| Tasks complete | 36 |
| Tasks incomplete | 0 |

### Build & Tests Execution
**Typecheck** (`npx tsc --noEmit -p tsconfig.app.json`): PASSED, exit 0 (no build run, per project rule).
**Tests** (`npx vitest run`, once): 300 files; 3557 passed / 1 failed. The only failure is the accepted `src/utils/excelUtils.test.ts` 'Manzana'. No flaky failures, no isolation reruns needed.
**ESLint** on changed/new files: 5 errors total.
- 4 pre-existing `no-explicit-any` (customerService.ts:289 updateCustomer, was :241; orderService.ts:834/837, were :857/860). Confirmed via `git show HEAD:path | eslint --stdin`.
- 1 NEW: `src/ui/features/customers/list/CustomersTable.tsx:20` `react-refresh/only-export-components` (exports helper `allEligibleSelected` alongside component). Tasks.md claims "only pre-existing" -> inaccurate.
**Coverage**: not run (not configured as a threshold).

### Spec Compliance Matrix
| Req | Scenario | Test | Result |
|-----|----------|------|--------|
| ACL-01 | Header + no filters panel | acl.test > encabezado: eyebrow, titulo, descripcion, Nuevo cliente; panel inexistente | COMPLIANT (copy deviates, see W1) |
| ACL-02 | Chip counts ignore search | acl > "conteos NO se piden de nuevo al buscar..." + customerService.counts.test + useCustomerCounts.test | COMPLIANT |
| ACL-02 | Counts respect guests toggle | counts.test (hideGuests true/false) + useCustomerCounts "hideGuests invalida" + acl toggle refetch | COMPLIANT |
| ACL-02 | Loading/error "—" | acl > chips "—" mientras cargan; error de conteos | COMPLIANT |
| ACL-02/06 | Inactivos chip | acl > chip Inactivos filtra status=inactivo y fila atenuada | COMPLIANT |
| ACL-03 | search + chip combine, reset page 1, clear selection | acl > buscar + chip; cambiar de chip limpia seleccion; characterization search | COMPLIANT (selection clear on search/guests toggle has no dedicated test, PARTIAL for that sub-clause, S2) |
| ACL-04 | Ciudad fallback | CustomerRowParts.test > municipio, si no departamento, si no guion | COMPLIANT |
| ACL-04 | Name opens profile | acl > el nombre enlaza al perfil; RowParts > nombre como enlace | COMPLIANT |
| ACL-04 | Row contents (phone/WA, badges, seller, "Sin asignar") | RowParts tests | PARTIAL: label is "Sin vendedor" not "Sin asignar" (W1) |
| ACL-05 | Empleado note | RowParts > empleado muestra la nota | PARTIAL: copy "Precio de empleado" not "Compras se descuentan en planilla" (W1) |
| ACL-06 | Inactive dim + badge | RowParts > inactivo; Table > fila inactiva atenuada | COMPLIANT |
| ACL-07 | Menu items by role/state | RowRowMenu.test (admin all, vendedor, reactivar); rules.test | COMPLIANT |
| ACL-07 | Seller role menu | acl > rol vendedor: sin Asignar/Vincular, sin checkboxes ni banner | COMPLIANT |
| ACL-08 | Deactivate | acl > Desactivar confirma y envia {status:inactivo}; refresca lista y conteos | COMPLIANT |
| ACL-08 | Deactivate cancelled | acl > Desactivar cancelado | COMPLIANT |
| ACL-07/08 | Reactivate | acl > cliente inactivo: Reactivar envia activo; useCustomerStatusChange.test | COMPLIANT |
| ACL-09 | Nobody has seller | acl > todos los elegibles sin vendedor; UnassignedBanner.test modo all; rules.test bannerMode | COMPLIANT |
| ACL-09 | Banner hidden | acl > sin clientes sin vendedor no hay banner | COMPLIANT |
| ACL-09 | Group filter + Ver todos | acl > banner "Asignar en grupo" filtra... "Ver todos" restaura | COMPLIANT |
| ACL-10 | Bulk partial failure | acl > fallo parcial 3 sel, 2do falla; customerBulkAssign.test; BulkAssignSellerModal.test | COMPLIANT |
| ACL-10 | Guest not selectable | acl > invitados: checkbox deshabilitado; CustomersTable.test | COMPLIANT |
| ACL-11 | Mobile cards/sheet/load more; desktop table only | acl > responsive (2 tests); Table.test cards | COMPLIANT |
| ACL-12 | i18n es/en real English | list/customersListI18n.test (6) + enLocalePlaceholders ratchet | COMPLIANT |

Compliance: 19/23 fully, 4 PARTIAL (all copy/minor), 0 failing, 0 untested.

### Specific checks
- R5a profile still works: ProfileActionsMenu now uses `useCustomerStatusChange` (same i18n keys, same toast/error, `onChanged` forwarded). Profile suites green in the full run. OK.
- Bulk never assigns guests, reports failures: targets = `rows.filter(selected && isBulkEligible)` (CustomerListView.tsx:166), checkbox disabled and guarded in Table/Cards; `runBulkAssign` is sequential, never throws, names failures. OK.
- Counts avoid 1000-row cap: 7 `head:true, count:'exact'` queries (customerService.ts getCustomerCounts). OK.
- Orders BulkActionBar: `selectedLabel` optional, falls back to `orders.list.bulk.selected`; orders suites green + new test. No regression.
- `getCustomerStats`/`CustomerHistoryModal`/`customers.view_profile`: no code consumers left. Only a stale test title string at `src/services/orderService.list.test.ts:100` mentions CustomerHistoryModal (S1).
- Single DOM: `useMediaQuery('(min-width: 1024px)')` selects Table OR Cards (CustomerListView.tsx:259-283). OK.
- Hardcoded Spanish in new UI: none (rg over list/, container, hook returned no accented/Spanish literals). en strings are real English.
- Role gating: `canAssignSeller` drives checkbox column, bulk bar, banner (bannerMode), Asignar menu item; vendedor retains read-only seller column (D14). No migration files in git status.

### Coherence (Design)
| Decision | Followed? | Notes |
|----------|-----------|-------|
| D1 store kept, search seeded from store | Yes | |
| D2 chip<->filters pure fns | Yes | |
| D3 head counts (7, extra `eligible`) | Yes (documented deviation 6->7) | |
| D4 unassigned predicate | Yes | |
| D5 Asignar en grupo = filter + checkboxes | Yes | handleAssignGroup forces hideGuests:true+status activo |
| D6 runBulkAssign | Yes (+aborted) | |
| D7 BulkAssignSellerModal | Yes | |
| D8 single assign via AssignSellerModal | Yes | |
| D9 useCustomerStatusChange | Yes (now both directions) | |
| D10 delete CustomerHistoryModal/getCustomerStats | Yes | |
| D11 useMediaQuery single DOM | Yes | |
| D12-D14 | Yes | |
| design.md currency | Deviated | design.md still says list only requests `inactivo` (D9 row), banner/menu wording partly updated under "Open Questions/Apply notes" but D9, File Changes and the interfaces block are stale (W2) |

### Issues Found

**CRITICAL**: None.

**WARNING**
- W1. Copy deviates from the spec text (ACL-01/04/05), spec not updated or code not aligned: eyebrow is "Clientes"/"Customers" (spec: "Operación"; `public/locales/es/common.json` customers.list.eyebrow, en equivalent at public/locales/en/common.json:164); no-seller label is "Sin vendedor"/"No seller" (spec: "Sin asignar"; `customers.list.row.noSeller`, rendered at src/ui/features/customers/list/CustomerRowParts.tsx:81); employee note is "Precio de empleado" (spec: "Compras se descuentan en planilla"; `customers.list.row.employeeNote`, CustomerRowParts.tsx:72). Tests mock i18n so they only assert keys and cannot catch this. Decide: change copy or amend spec.
- W2. `design.md` not updated for resolutions/deviations (D9 text, File Changes, `CustomerCounts`/`BulkAssignResult` interface block, ACL test file name, BulkActionBar `selectedLabel`). Flagged as requested.
- W3. New ESLint error `src/ui/features/customers/list/CustomersTable.tsx:20` (`react-refresh/only-export-components`: `allEligibleSelected` exported from a component file). tasks.md 7.1 states only pre-existing errors; false. Move helper to `customerListRules.ts`.

**SUGGESTION**
- S1. Stale test title referencing the deleted modal: `src/services/orderService.list.test.ts:100`.
- S2. No dedicated test that selection clears on search and on the guests toggle (only on chip change and page change); `CustomerListView.tsx:108-115`.
- S3. `handleAssignGroup` (CustomerListView.tsx:116-119) silently forces `hideGuests:true`; the Todos chip shows selected while the list is filtered (only the banner signals it). Acceptable, but worth a UX note.
- S4. Mobile load-more does not clear selection (CustomerListView.tsx:126-128); harmless since selection stays valid for loaded rows.

### Verdict
PASS WITH WARNINGS

Behavior, TDD evidence, types and the full suite are all green (only the accepted 'Manzana' failure). Open items are copy-vs-spec mismatches, one new lint error and a stale design.md.
