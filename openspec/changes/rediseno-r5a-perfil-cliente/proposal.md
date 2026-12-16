# Proposal: Rediseño R5a — Perfil del cliente

## Intent

There is no customer detail screen: data, purchase history and "repeat order" are split across the list's inline buttons and `CustomerHistoryModal`. Build `/clientes/:id` from PDF slide 08/10 ("Datos y contacto en un solo lugar", "Total comprado, cada cuánto compra y días sin comprar", "Historial con Volver a pedir"). Frontend only, 0 migrations. Built BEFORE R4b (the list will link the name here).

## Scope

### In Scope
- Route `/clientes/:id` (lazy), "< Clientes" back link, not-found/no-access state
- Header: avatar, name, chips (Activo/Inactivo, Lista), guest/linked badges, "Cliente desde {mes año} · compra cada N días, normalmente los {día}", contact/phone+WhatsApp/address/seller ("Sin asignar" red)
- Actions: "+ Hacer pedido"; "…" menu: Editar, Asignar vendedor (admin/supervisor), Vincular/Desvincular cuenta, Desactivar/Reactivar
- 3 KPIs: Total comprado (D2) + "En N pedidos"; Compra cada N días (median, ≥3 orders, SV weekday mode); Sin comprar desde (informational)
- History 10/page (excl. Draft, incl. Cancelled): number+date+note, "N productos · M cajas", status, total; row → `/pedidos/:id`; menu Volver a pedir / Ver detalle / Ver PDF
- Extract the create/edit modal from `CustomerListView` into a shared component (characterization tests first)
- Move `formatMoney/formatInt` to `src/utils`; i18n `customerProfile.*` with real English; mobile stacked + sheet menus

### Out of Scope
- "Su pedido de siempre" panel and every recurring-order button (R5b, with recurrentes) — no placeholders
- R4b list redesign; removing `CustomerHistoryModal` (stays until R4b)
- Aggregation RPCs; credit/balance

## Capabilities

### New Capabilities
- `admin-customer-profile`: route/access, header, actions menu, KPIs, history, row actions, states, mobile, i18n

### Modified Capabilities
- None (edit modal extraction and link controls refactor keep behavior)

## Approach

Exploration approach B. Feature folder `src/ui/features/customers/profile/`. Pure helpers (`customerKpis`, `orderLineSummary`, `profileFormat`) with injected `now` and `svTime`. Additive service reads: `customerService.getCustomerById`, `orderService.getCustomerSaleFacts` (chunked past the 1000-row cap), `orderService.getCustomerOrderHistory`. Three independent blocks (customer / KPIs / history) via `useHomeQuery` + `HomeBlock`. "Volver a pedir" and "Ver PDF" reuse `useOrderActions` unchanged.

## Affected Areas

| Area | Impact |
|------|--------|
| `src/AdminApp.tsx` | Modified: route |
| `src/ui/features/customers/profile/` | New |
| `src/ui/features/customers/components/CustomerFormModal.tsx` | New (extracted) |
| `CustomerListView.tsx`, `CustomerLinkControls.tsx`, `useCustomerManagement.ts` | Modified (behavior-preserving) |
| `src/services/{customerService,orderService}.ts` | Additive reads |
| `src/utils/numberFormat.ts` | New (moved) |
| `public/locales/{es,en}/common.json` | `customerProfile.*` |

DB/RLS: **none**. Visibility = `clientes.can_view` + existing RLS (seller `own` sees only own customers/orders).

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Modal extraction regresses list | Med | Characterization tests first |
| KPIs truncated at 1000 rows | Low | Chunked `.range` loop |
| Seller with `own` scope sees partial KPIs | Med | Documented: KPIs = visible orders |
| No entry point until R4b | Med | "Ver perfil" link in history modal (open issue) |

## Rollback Plan

Revert R5a commits; no migrations. List and history modal keep working.

## Success Criteria

- [ ] Matches PDF 08/10 minus panel/recurring buttons
- [ ] KPI rules (D2, median ≥3, SV weekday) covered by unit tests
- [ ] List modal behavior unchanged (characterization green)
- [ ] vitest + tsc green; [EN] ratchet passes; 0 migrations
