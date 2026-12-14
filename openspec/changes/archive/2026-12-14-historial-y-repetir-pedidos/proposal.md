# Proposal: Historial completo + Repetir pedido + vínculo cliente-cuenta

## Intent

Hoy el cliente de la tienda solo ve sus pedidos web, con estado crudo y un bug ('In Preparation' cae en "En proceso"). No puede repetir una compra, y sus pedidos hechos por un vendedor no aparecen porque su cuenta no está vinculada a su ficha de cliente. En el admin, "Duplicar pedido" reusa lotes viejos a precio viejo y descarta productos en silencio.

## Scope (slices desplegables por separado)

| Slice | Entrega |
|-------|---------|
| **S1 Historial** | Helper `store_product_key()` IMMUTABLE. `store_list_my_orders` nuevo: incluye origin 'interno', excluye Draft, devuelve `order_id`, `product_key` por ítem, estado de cliente mapeado en SQL y `awaiting_confirmation`. Tope 100. UI con 4 estados. |
| **S2 Repetir pedido** | RPC anon `store_get_products_by_keys` (máx. 30). Botón "Repetir pedido" que SUMA al carrito con el precio actual y lista los no disponibles. |
| **S3 Email + auto-vínculo** | Campo Email en el form de Clientes. `link_customer_to_auth_user`: trigger al confirmar el email, camino INSERT ya confirmado y backfill. |
| **S4 Vínculo manual** | RPCs `admin_link_…`/`admin_unlink_…` (solo admin y supervisor), modal de confirmación y badge "Vinculado". |
| **S5 Duplicar (admin)** | Resolver por (name, caliber, quality) contra los lotes activos (FIFO), con precio VIGENTE y `skipped[]` informado. |

### Out of Scope
Inventario por bodega, vínculo por teléfono, cambio de email, notificaciones de estado, paginación >100, importar emails por Excel.

## Capabilities

### New Capabilities
- `store-reorder`: repetir un pedido desde el historial contra el catálogo actual.
- `customer-account-linking`: vínculo automático por email confirmado, vínculo/desvínculo manual y merge.
- `admin-order-duplicate`: duplicar un pedido por identidad de producto y precio vigente.

### Modified Capabilities
- `store-customer-accounts`: "Mis pedidos" pasa a 4 estados, incluye pedidos de staff y order id/product_key. Se resuelve la DECISIÓN de vincular un cliente existente.
- `store-public-catalog`: consulta batch por keys y helper único de `product_key`.
- `store-web-orders`: el carrito acepta agregar varios ítems de una vez (tope 30 líneas, clamp 500).

## Approach

- **Estados** (en SQL): Pending/Approved → Recibido (web Pending + "Pendiente de confirmación"); In Preparation → En preparación; Delivered → Entregado; Cancelled/Rejected → Cancelado. Nunca se exponen notas, vendedor ni descuentos extra.
- **Vínculo**: 1 solo candidato (mismo tenant, email case-insensitive, `auth_user_id` NULL, no WhatsApp, no staff). Se mueven las órdenes de la fila auto-creada, que queda soft-deleted. Todo dentro de `EXCEPTION WHEN OTHERS` para no bloquear nunca la confirmación.
- **Repetir**: por `product_key` contra el catálogo actual, nunca por `product_id` de lote.

## Affected Areas (DB/RLS multi-tenant)

| Área | Impacto |
|------|---------|
| `supabase/migrations/` | Nuevas: helper, DROP+CREATE de `store_list_my_orders`, RPC batch, merge, trigger en `auth.users`, ajuste de `handle_new_user`, backfill, RPCs admin e índice `lower(btrim(email))`. Todas con DO-block de autoverificación. |
| `storeService.ts`, `OrderStatusList.tsx`, `MyOrdersPage`, `useMyOrders`, `cartStore.ts` | S1/S2 |
| `CustomerListView.tsx`, `customerService.ts`, `useCustomerManagement.ts` | S3/S4 |
| `orderStore.ts`, `productService.ts` | S5 |
| `public/locales/{es,en}/common.json` | Estados, repetir y vincular |

## Risks

| Riesgo | Prob. | Mitigación |
|--------|-------|------------|
| Un trigger en `auth.users` bloquea confirmaciones | Med | `EXCEPTION WHEN OTHERS` + WARNING y autoverificación |
| Email mal tipeado expone el historial a un tercero | Med | Solo email confirmado, 1 candidato, modal que muestra lo que se expone, desvincular |
| La firma nueva de `store_list_my_orders` rompe el front | Med | Front y migración salen en el mismo push y el front tolera ambos formatos |
| Renombrar en el Excel cambia `product_key` | Alta | Limitación documentada: el ítem aparece "ya no disponible" |
| Clientes con email NULL: el auto-vínculo no matchea | Alta | Campo Email (S3) + vínculo manual (S4) |

## Rollback Plan

- Front: revertir el deploy de Vercel por slice.
- SQL: migración `down` que restaura `store_list_my_orders` y `handle_new_user` previos y hace DROP del trigger y de las RPCs nuevas. Columna e índice se pueden dejar.
- Vínculos: `admin_unlink`. El merge registra la fila origen (`merged_into`) para poder restaurar la fila soft-deleted y sus órdenes.

## Dependencies
"Confirm email" activo en producción (confirmado).

## Success Criteria
- [ ] El historial muestra pedidos web y de staff, sin Draft, con los 4 estados. 'In Preparation' se ve bien.
- [ ] Repetir suma al carrito con el precio actual y lista los no disponibles.
- [ ] Al confirmar el email se vincula exactamente un candidato. 0 o >1 candidatos no vinculan, y la confirmación nunca falla.
- [ ] Un vendedor no puede vincular. Admin y supervisor pueden vincular y desvincular.
- [ ] Duplicar no reusa lotes `unavailable`, usa el precio vigente e informa los omitidos.
- [ ] Los tests existentes siguen en verde.
