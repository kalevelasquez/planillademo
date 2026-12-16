# Proposal: Rediseño R4b — Lista de Clientes

## Intent

Rebuild `/clientes` to PDF screen 07/10: price-list chips with counts, "sin vendedor" banner + group assignment, one-click WhatsApp, row "…" menu, name → profile (R5a). The current 845-line `CustomerListView` (inline seller `<select>`, filters panel, five icon buttons) is the last un-redesigned OPERACIÓN list.

## Scope

### In Scope
- Header (eyebrow OPERACIÓN, "+ Nuevo cliente"); chips Todos/Mayoreo/Cliente/Empleado/Inactivos with global counts (respect "Ocultar invitados").
- Columns: Empresa y contacto (avatar, name link `/clientes/:id`, guest/linked/inactive badges), Teléfono + WhatsApp, Ciudad (municipality → department), Lista de precios (+ planilla note for `empleado`), Vendedor ("Sin asignar" alert), "…".
- Menu: Hacer pedido, Asignar vendedor, Historial de pedidos (→ profile), Editar cliente, Vincular/Desvincular cuenta, Desactivar (ConfirmModal).
- Banner "N clientes sin vendedor" (N>0 && `canAssignSeller`) + bulk assign (checkboxes, guests excluded, failure summary).
- Mobile cards + sheet menu; inactive rows dimmed.
- Remove status/department filters panel, inline seller select and `CustomerHistoryModal`.
- New i18n keys es/en with real English.

### Out of Scope
- DB/RLS/RPC changes (bulk = N single updates); URL-as-state for this list; translating the `customers` [EN] debt; reactivation from the menu (via Editar).

## Capabilities

### New Capabilities
- `admin-customers-list`: staff customer list layout, chips/counts, banner, row menu, bulk seller assignment, mobile.

### Modified Capabilities
- None (`customers-guest-visibility` CGV-01..03 and `customer-account-linking` keep their requirements; only the trigger surface moves into the menu).

## Approach

Frontend-only, on top of R5a (shared `CustomerFormModal`, `AssignSellerModal`, `useCustomerLinkFlow`, `addressLines`, profile route). Split into `customers/list/` (pure rules, counts hook, bulk runner, table/cards/menu), keep `customerStore` as data source. Extract the Desactivar flow from `ProfileActionsMenu` into a shared hook. Strict TDD, characterization first.

## Affected Areas

| Area | Impact |
|------|--------|
| `src/ui/features/customers/CustomerListView.tsx` | Modified (container rewrite) |
| `src/ui/features/customers/list/*` | New |
| `src/ui/features/customers/hooks/useCustomerStatusChange.ts` | New (from R5a menu) |
| `src/ui/features/customers/profile/ProfileActionsMenu.tsx` | Modified (uses hook) |
| `src/ui/features/customers/components/CustomerHistoryModal.tsx` (+test) | Removed |
| `src/services/customerService.ts`, `src/store/customerStore.ts` | Modified (`unassigned` filter, counts) |
| `public/locales/{es,en}/common.json` | `customers.list.*` |

DB migration / RLS impact: **none**.

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| R5a not merged / changes on merge | Med | Batch 0 gate: rebase onto main after R5a |
| Bulk partial failures (no transaction) | Med | Per-id result + summary; refetch list/counts |
| 6 count queries per load | Low | `head:true`, refresh only on mutations |
| Existing list tests depend on markup | High | Characterization first; adapt triggers only |

## Rollback Plan

Revert the R4b commit(s); no data or schema touched. R5a pieces stay intact.

## Dependencies

- R5a (`rediseno-r5a-perfil-cliente`) merged to main.

## Success Criteria

- [ ] All `admin-customers-list` scenarios covered by tests; full suite green (except accepted `excelUtils` 'Manzana').
- [ ] `tsc` + lint clean; no new `[EN]` placeholders.
- [ ] Zero migrations in the diff.
