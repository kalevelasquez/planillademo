# Design: Historial completo + Repetir pedido + vínculo cliente-cuenta

> Nota de tamaño: supera el presupuesto de 800 palabras a propósito; el orquestador pidió firmas, algoritmo de merge, rollout y rollback por slice. Las decisiones van en tablas.

## Enfoque técnico

Cinco slices desplegables por separado (S1→S5). Cada uno = 1-2 migraciones idempotentes con DO-block de autoverificación + su `.down.sql` en `supabase/rollback/` (patrón existente) + front. Toda la lógica sensible (mapeo de estados, vínculo, resolución de lotes) vive en SQL; el front solo presenta.

## Hallazgos verificados que condicionan el diseño

| # | Hallazgo | Evidencia |
|---|----------|-----------|
| H1 | La fórmula de `product_key` está duplicada 3 veces: `md5(lower(name)\|\|'\|'\|\|coalesce(caliber,'')\|\|'\|'\|\|coalesce(quality,''))`, sin trim | `20261128100000_rpcs_catalogo_tienda.sql:65`, `20261217100000_pedidos_whatsapp_rpcs.sql:148,165` |
| H2 | El guard `fn_guard_pedido_web_pending` lanza WA005 en CUALQUIER UPDATE de un pedido web Pending salvo que `teknergy.web_order_op = <id del pedido>`. Mover pedidos en el merge DEBE fijar la marca por fila | `20261215100000_bloqueo_pedidos_web_pending.sql:107-113` |
| H3 | `uq_customers_auth_user_id` es un índice único COMPLETO (no parcial): hay que liberar `S.auth_user_id` antes de asignarlo a X | `20261127100000_handle_new_user_ramificado.sql:49-50` |
| H4 | `customers.email` no tiene ninguna constraint de unicidad; solo `orders.customer_id` referencia a `customers` | rg sobre migraciones; `20260221000000_init_schema.sql:71` |
| H5 | Los triggers de `orders` en UPDATE son `OF status` (aprobar/cancelar): cambiar `customer_id` no mueve stock | `20260305143525…:87`, `20260311030000…:39` |
| H6 | `store_create_order` cuenta el tope de 3 Pending web POR `customer_id` y exige `status='activo'` (SW008) | `20261217100000_pedidos_whatsapp_rpcs.sql:229-259` |
| H7 | No existe el estado `Rejected`: rechazar = `Cancelled` + `rejection_reason` | `20260311010000_sync_order_statuses.sql:19-20` |
| H8 | `duplicateSpecificOrder` usa ids de LOTE sin filtro de status y precio histórico | `src/store/orderStore.ts:191-208`, `src/services/productService.ts:509-521` |
| H9 | `assert_internal_user()` solo es ejecutable por service_role; se usa desde funciones DEFINER | `20261129090000_blindar_rpcs_definer.sql:51-88` |

## Decisiones de arquitectura

| Decisión | Elegido | Rechazado | Por qué |
|----------|---------|-----------|---------|
| D1 Helper de key | `store_product_key(text,text,text)` IMMUTABLE con la fórmula EXACTA actual (sin trim) | Normalizar (trim/unaccent) | Cambiar la fórmula invalida claves de carritos persistidos (`teknergy-cart-v1`) y de historial. Las funciones existentes NO se reescriben en este cambio (hot path); un DO-block verifica que su `prosrc` siga conteniendo la expresión literal y que helper = inline sobre todos los `products` |
| D2 Forma de `store_list_my_orders` | Conserva `status` crudo y AGREGA columnas | Reemplazar `status` | Agregar columnas es compatible hacia atrás para el front viejo: la migración puede salir antes que el front |
| D3 Estado de cliente | Mapeado en SQL a códigos estables `received / in_preparation / delivered / cancelled` + `awaiting_confirmation` | Mapear en el front | Una sola fuente de verdad; corrige el bug `'In Preparation'` |
| D4 Repetir | RPC anon batch `store_get_products_by_keys` + `cartStore.addMany` | RPC `store_reorder_preview(order_id)`; N llamadas a `getProduct` | 1 request, datos públicos, el checkout ya revalida |
| D5 Auto-vínculo | Trigger nuevo `AFTER UPDATE OF email_confirmed_at` + trigger nuevo `AFTER INSERT` (solo si ya confirmado) | Modificar `handle_new_user`; vínculo perezoso en los RPC | No tocar `handle_new_user` (alto riesgo y muy verificado). `on_auth_user_created_link` se ordena alfabéticamente DESPUÉS de `on_auth_user_created`, así que S ya existe |
| D6 Merge | Una función interna para auto, backfill y manual + tabla de auditoría con `moved_order_ids` | Solo columna `merged_into` | El rollback exacto necesita saber qué pedidos se movieron |
| D7 Unicidad de email | Sin UNIQUE. Índice funcional parcial + normalización en el servicio | UNIQUE por tenant | Por diseño S y X comparten email hasta el merge, y puede haber duplicados en prod (la migración fallaría). La ambigüedad (>1) no vincula |
| D8 Duplicar (admin) | RPC SECURITY INVOKER `resolve_order_for_duplicate(order_id)` | Filtro en el cliente con `.in('name')` | PostgREST no filtra por `lower(name)`; INVOKER respeta la RLS (un vendedor solo ve lo suyo) y reutiliza el helper |
| D9 Precio al duplicar | `unitPrice` = precio actual del lote resuelto; NO se copian los descuentos de línea ni el precio negociado | Mantener los descuentos | Los descuentos eran relativos a un precio viejo. Se conservan las notas de línea y de pedido |

## Slices: migraciones, contratos, front

### S1 Historial — `20261218090000_historial_pedidos_cliente.sql`
- `store_product_key(p_name text, p_caliber text, p_quality text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = public, pg_temp`. GRANT EXECUTE a anon y authenticated (es inocuo).
- `DROP FUNCTION IF EXISTS store_list_my_orders(); CREATE FUNCTION store_list_my_orders() RETURNS TABLE(order_id uuid, order_number text, status text, customer_status text, awaiting_confirmation boolean, total_amount numeric, created_at timestamptz, items jsonb, rejection_reason text)`: DEFINER, mismas guardas (42501 sin sesión o staff). Filtro: `customer_id = v_cust AND status <> 'Draft'` (sin filtro de origin). Mapeo: Pending/Approved→`received`; `In Preparation`→`in_preparation`; Delivered→`delivered`; Cancelled→`cancelled`; ELSE NULL. `awaiting_confirmation = (origin='web' AND status='Pending')`. Items agrupados por `store_product_key(...)`: `{product_key,name,caliber,quality,quantity,unit_price,total_price}`. `rejection_reason` solo si `origin='web' AND status='Cancelled'`. Nunca devuelve notas, vendedor ni descuentos. `LIMIT 100`. REVOKE de PUBLIC/anon/service_role y GRANT a authenticated.
- DO-blocks: firma y columnas; `prosrc` sin `origin = 'web'`; equivalencia helper↔inline; datos sintéticos `ZZ` (web Pending, interno Approved, `In Preparation`, Draft, Cancelled interno con motivo) → assert de mapeo, exclusión de Draft y motivo NULL en el interno. Todo con rollback por sub-bloque, como en los anteriores.
- Rollback: `20261218090000_historial_pedidos_cliente.down.sql` recrea la versión de `20261215090000:390-447` y hace DROP del helper (antes, S2 tiene que estar revertido).
- Front:
  - `storeService.ts`: `MyOrder` + `id: string|null`, `customerStatus: CustomerOrderStatus`, `awaitingConfirmation: boolean`; `MyOrderItem` + `productKey: string|null`. Exportar `toCustomerStatus(raw)` como FALLBACK cuando `customer_status` no viene (forma vieja) y `awaiting = status==='Pending'`.
  - `OrderStatusList.tsx`: 4 badges por `customerStatus` + sub-etiqueta. `key` = `id ?? orderNumber`.
  - i18n `store.orders.status.{received,in_preparation,delivered,cancelled,unknown}` y `store.orders.awaitingConfirmation`, en es y en.

### S2 Repetir — `20261218100000_rpc_productos_por_keys.sql`
- `store_get_products_by_keys(p_tenant_id uuid, p_keys text[]) RETURNS TABLE(product_key, name, caliber, quality, price, image_url, availability)`: DEFINER STABLE. Valida que `cardinality(p_keys) <= 30` (si no, SW004) y normaliza con `lower(btrim())` + DISTINCT. Lee de `store_catalog_groups`. GRANT a anon y authenticated.
- Front: `storeService.getProductsByKeys(keys)`; `cartStore.addMany(lines: {product: StoreProduct, qty}[]) => {added: string[], merged: string[], soldOut: string[], overLimit: string[]}`. SUMA con clamp a 500 y tope de 30 líneas. Hook `useReorder()`: cruza `items` × catálogo. Ausente o `Agotado` = no disponible. Luego navega al carrito con aviso (`StoreNotice`) que lista lo no disponible. Botón "Repetir pedido" en `OrderStatusList` solo si algún ítem trae `productKey` (con la forma vieja se oculta).
- Rollback: DROP de la RPC y revert del front.

### S3 Email + auto-vínculo — `20261219090000_vinculo_cliente_cuenta.sql` y `20261219100000_backfill_vinculo_cliente_cuenta.sql`
- Esquema: `customers.merged_into uuid REFERENCES customers(id)`, `customers.linked_at timestamptz`. `CREATE INDEX IF NOT EXISTS idx_customers_email_link ON customers (tenant_id, lower(btrim(email))) WHERE deleted_at IS NULL AND auth_user_id IS NULL`. Tabla `customer_account_links(id, tenant_id, customer_id, auth_user_id, source_customer_id, moved_order_ids uuid[], source text CHECK IN ('auto','backfill','manual'), actor uuid, linked_at, unlinked_at, unlinked_by)` con RLS activada y sin políticas, y REVOKE ALL de anon/authenticated.
- `link_customer_to_auth_user(p_auth_user_id uuid, p_target_customer uuid DEFAULT NULL, p_source text DEFAULT 'auto', p_actor uuid DEFAULT NULL) RETURNS text` (`linked|no_candidate|ambiguous|not_eligible|already_linked`): DEFINER y SET search_path = public, pg_temp. REVOKE de PUBLIC, anon, authenticated y service_role.

**Algoritmo de merge** (una transacción):
1. Cargar U de `auth.users`: exigir `email_confirmed_at NOT NULL` y que NO exista en `user_profiles`. Si no, `not_eligible`.
2. Tenant de la tienda (`store_enabled AND is_active`). Tomar `pg_advisory_xact_lock(hashtext('customer_link:'||tenant||':'||lower(btrim(U.email))))`.
3. Si ya existe un customer con `auth_user_id=U AND linked_at NOT NULL`, devolver `already_linked`.
4. Candidatos X: el `p_target_customer` (manual) o los que cumplan `tenant` + `lower(btrim(email)) = lower(btrim(U.email))` + `auth_user_id IS NULL` + `deleted_at IS NULL` + `source IS DISTINCT FROM 'whatsapp'`, con `FOR UPDATE`. 0 → `no_candidate`; >1 → `ambiguous` (en manual, X debe cumplir lo mismo salvo la igualdad de email).
5. S = `customers WHERE auth_user_id = U FOR UPDATE` (puede no existir).
6. Por cada pedido de S (`FOR UPDATE`): `set_config('teknergy.web_order_op', id, true)` y `UPDATE orders SET customer_id = X`. Se acumula en `moved`. Al final la marca vuelve a `''` (H2).
7. Completar en X SOLO las columnas NULL (`contact_name, phone, address, department, municipality`) con las de S.
8. `UPDATE S SET auth_user_id = NULL, deleted_at = now(), merged_into = X`. Luego `UPDATE X SET auth_user_id = U, linked_at = now()` (H3: en ese orden).
9. INSERT en `customer_account_links` y RETURN `linked`.

Efectos: los Pending de S pasan a contar en el tope de X (H6). Es aceptable: no se pierde nada y a lo sumo bloquea un pedido nuevo hasta aprobar. Si X está `inactivo` el cliente ve el historial pero no compra (SW008, documentado).

- Triggers (nunca lanzan): `fn_link_customer_on_confirm()` DEFINER envuelve la llamada en `BEGIN … EXCEPTION WHEN OTHERS THEN RAISE WARNING`.
  - `on_auth_user_confirmed_link AFTER UPDATE OF email_confirmed_at ON auth.users FOR EACH ROW WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)`.
  - `on_auth_user_created_link AFTER INSERT ON auth.users FOR EACH ROW WHEN (NEW.email_confirmed_at IS NOT NULL)`.
- Backfill (migración aparte, idempotente): recorre los U confirmados, no staff, con un S `linked_at IS NULL AND deleted_at IS NULL`. Cada uno en su sub-bloque con EXCEPTION y `source='backfill'`. Hace RAISE NOTICE con los conteos.
- DO-blocks: los triggers existen con su WHEN; `prosrc` contiene `EXCEPTION WHEN OTHERS` y `teknergy.web_order_op`. Escenarios sintéticos: 1 candidato (con pedido web Pending movido), 0, 2 (ambiguo), invitado WhatsApp, staff. Y que un error forzado no aborte el UPDATE de `auth.users`.
- Front: `Customer` + `email?`, `auth_user_id?`, `linked_at?`. Campo Email en el form de `CustomerListView.tsx` (~:643-784), normalizado con `lower(trim())` en `customerService` y `''` → null. Validación de formato. i18n `customers.input_email`.
- Rollback (`.down.sql`): DROP de los dos triggers, de `fn_link_customer_on_confirm` y de `link_customer_to_auth_user`. Columnas, índice y tabla se mantienen. Revertir un vínculo concreto = el unlink de S4 o el SQL manual documentado usando `customer_account_links`.

### S4 Vínculo manual — `20261220090000_vinculo_manual_admin.sql`
- Guarda común: `assert_internal_user()` + `get_auth_roles() && ARRAY['admin','supervisor']`; si no, 42501. El customer tiene que ser del tenant de la sesión.
- `admin_preview_customer_link(p_customer_id uuid, p_email text) RETURNS TABLE(account_found boolean, account_confirmed boolean, account_is_staff boolean, account_already_linked boolean, orders_to_expose int, store_orders_to_move int)`.
- `admin_link_customer_to_store_account(p_customer_id uuid, p_email text) RETURNS TABLE(result text, moved_orders int)`: delega en `link_customer_to_auth_user(U, p_customer_id, 'manual', auth.uid())`.
- `admin_unlink_customer_store_account(p_customer_id uuid) RETURNS void`: toma el último `customer_account_links` abierto de X. Devuelve a S los `moved_order_ids` que siguen en X (con la marca por fila), restaura S (`deleted_at = NULL, merged_into = NULL`), pone `X.auth_user_id = NULL, linked_at = NULL` y `S.auth_user_id = U` (en ese orden) y cierra el evento. Sin evento: solo libera X.
- SQLSTATE nuevos (prefijo libre `CL`): CL001 customer_not_found, CL002 customer_not_eligible, CL003 customer_already_linked, CL004 account_not_found_or_unconfirmed, CL005 account_is_staff, CL006 account_already_linked, CL007 ambiguous, CL008 not_linked.
- GRANT EXECUTE a authenticated (la guarda va adentro). DO-blocks: un vendedor recibe 42501; link y unlink son ida y vuelta exactos.
- Front: `customerService.previewLink/linkStoreAccount/unlinkStoreAccount`; `useCustomerManagement` + componente `LinkStoreAccountModal` (2 pasos: email → preview → confirmar). Badge "Vinculado" si `linked_at`. Botón visible solo para admin/supervisor (el servidor igual lo valida). i18n para el error CLxxx.

### S5 Duplicar (admin) — `20261221090000_resolver_duplicar_pedido.sql`
- `resolve_order_for_duplicate(p_order_id uuid) RETURNS TABLE(product_key text, name text, caliber text, quality text, quantity int, notes text, resolved_product_id uuid, current_price numeric)`: LANGUAGE sql STABLE **SECURITY INVOKER**, filtrada por `tenant_id = get_auth_tenant_id()`. Agrupa las líneas por key (suma cantidades) y resuelve con LATERAL el lote `status='active' AND available_quantity > 0` de la misma key, en orden `entry_date ASC NULLS LAST, created_at ASC` (FIFO). `resolved_product_id` NULL = no disponible. Nunca revive lotes `unavailable`.
- Front: `orderService.resolveForDuplicate`. `duplicateSpecificOrder` carga los `resolved_product_id` con `getProductsByIds`, `unitPrice = current_price` y sin descuentos de línea, y devuelve `{skipped: {name,caliber,quality}[]}`. `useOrderActions.ts:351` y `CatalogView.tsx:209` muestran un toast con los omitidos.
- Rollback: DROP de la función y revert del front.

## Despliegue y convivencia de formatos

`main` auto-aplica las migraciones. Orden seguro por slice: la migración sale en el mismo push que el front. El front nuevo tolera la forma vieja (sin `customer_status` usa el fallback de mapeo; sin `product_key` oculta "Repetir"). El front viejo tolera la nueva porque `status` se conserva. S2 depende de S1 (`product_key`), S4 de S3 y S5 es independiente.

## Testing (Strict TDD, `npx vitest run`)

| Slice | Unit / componente | SQL |
|-------|-------------------|-----|
| S1 | `storeService.listMyOrders` en las dos formas; `toCustomerStatus`; `OrderStatusList` 4 estados + sub-etiqueta + 'In Preparation' | DO-blocks de mapeo, Draft y motivo |
| S2 | `cartStore.addMany` (suma, clamp, tope 30, agotado); `useReorder`; botón oculto con la forma vieja | límite de 30 y keys inexistentes |
| S3 | form Email (normaliza y valida); tipos `Customer` | escenarios 0/1/>1, invitado, staff, Pending movido, trigger que no aborta |
| S4 | modal (preview, confirmar, mapeo CLxxx); badge; visibilidad por rol | vendedor 42501; ida y vuelta link/unlink |
| S5 | `duplicateSpecificOrder` con lote reemplazado, `unavailable`, precio vigente y `skipped` | FIFO, solo `active` con stock, RLS de vendedor |

## Preguntas abiertas (no bloqueantes)
- [ ] ¿Los pedidos `Pending` de staff (legacy) deben mostrar "Pendiente de confirmación"? Hoy NO (`awaiting_confirmation` solo para web).
- [ ] Unificar en un cambio posterior `store_catalog_groups` y `store_place_order_internal` sobre el helper.
