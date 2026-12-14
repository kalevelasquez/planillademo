# Tasks: Historial completo + Repetir pedido + vinculo cliente-cuenta

> Nota de tamano: excede el presupuesto de 530 palabras a proposito (5 slices, RED/GREEN, checklists manuales).
> Strict TDD: RED (test falla / assertions escritas) -> GREEN -> REFACTOR. SQL: la prueba vive en DO-blocks de la propia migracion; el front usa vitest con RPCs mockeadas (`npx vitest run`).
> Push a `main` auto-aplica migraciones: si un DO-block falla no se aplica nada. Migracion y front salen en el mismo push. Rollback = `.down.sql` en `supabase/rollback/`.
> Shell: bat/rg/fd/sd/eza. No build, no commit, no leer .env.
> Siglas de spec: SCA store-customer-accounts, SPC store-public-catalog, SRO store-reorder, SWO store-web-orders, CAL customer-account-linking, AOD admin-order-duplicate.
> Leyenda: [P] = paralelizable con las tareas [P] de su mismo grupo (archivos disjuntos); [MANUAL] = paso del usuario.
> Verificacion de slice (tarea final de cada uno): `npx vitest run` completo, `npx tsc --noEmit`, lint (`npx eslint <archivos cambiados>`). Unica falla base aceptada: `src/utils/excelUtils.test.ts` 'Manzana'.
> Nota S3: las migraciones de S3 se renombraron a 20261222* (deben ir DESPUES de 20261221090000). S4 depende de S3 y se implemento como `20261223090000_vinculo_manual_admin.sql` (posterior a 20261222100000).
> Dependencias: S1 -> S2; S3 -> S4; S5 independiente. S1 y S5 pueden ir en paralelo; S3 tambien.

## S1 - Historial + estados + helper (`20261218090000_historial_pedidos_cliente.sql`)

- [x] 1.1 RED SQL: escribir al final de la migracion los DO-blocks (firma/columnas de `store_list_my_orders`; `prosrc` sin `origin = 'web'`; helper = inline sobre todos los `products`; sinteticos `ZZ`: web Pending, interno Approved, `In Preparation`, Draft, Cancelled interno con motivo). Sin implementacion aun: debe fallar. (SCA Mapeo de estados, Pendiente de confirmacion, Draft oculto, Sin datos internos; SPC Misma clave)
- [x] 1.2 GREEN SQL: crear `supabase/migrations/20261218090000_historial_pedidos_cliente.sql`: `store_product_key` IMMUTABLE (formula exacta, sin trim) + GRANT anon/authenticated; `DROP`+`CREATE store_list_my_orders` con columnas nuevas, mapeo, `awaiting_confirmation`, items por key, `rejection_reason` solo web, LIMIT 100, REVOKE/GRANT. (SCA Lista de pedidos web y staff, Tope de 100, Aislamiento, Sesion requerida; SPC Lote distinto misma clave)
- [x] 1.3 Crear `supabase/rollback/20261218090000_historial_pedidos_cliente.down.sql` (recrea version de `20261215090000:390-447`, DROP helper; requiere S2 revertido antes).
- [x] 1.4 [P] RED vitest `src/services/storeService.test.ts`: `listMyOrders` con forma nueva y vieja; `toCustomerStatus` ('In Preparation' -> in_preparation, desconocido -> unknown); fallback `awaiting = status==='Pending'`. (SCA Mapeo de estados, Pendiente de confirmacion)
- [x] 1.5 [P] RED vitest `OrderStatusList` (junto a `src/components/store/OrderStatusList.tsx`): 4 badges, sub-etiqueta "pendiente de confirmacion", `key = id ?? orderNumber`. (SCA Mapeo de estados, Pendiente de confirmacion)
- [x] 1.6 GREEN `src/services/storeService.ts`: `MyOrder` (+`id`, `customerStatus`, `awaitingConfirmation`), `MyOrderItem` (+`productKey`), export `toCustomerStatus` con fallback.
- [x] 1.7 GREEN `OrderStatusList.tsx` + i18n es/en `store.orders.status.{received,in_preparation,delivered,cancelled,unknown}` y `store.orders.awaitingConfirmation` (en ambos locales).
- [x] 1.8 REFACTOR: quitar el mapeo roto `'In Preparation'` del front y cualquier mapeo duplicado; tests siguen verdes.
- [x] 1.9 Verificacion S1 (comandos de arriba).
- [x] 1.10 [MANUAL] Tras push, en produccion: (a) login cliente en tienda -> Mis pedidos muestra pedidos web y de staff; (b) web Pending dice "Pendiente de confirmacion"; (c) un pedido en preparacion muestra "En preparacion"; (d) no aparecen Draft ni notas internas; (e) admin sigue viendo el menu completo. — QA prod 2026-12-14 PASS

## S2 - Repetir pedido (`20261218100000_rpc_productos_por_keys.sql`) [requiere S1]

- [x] 2.1 RED SQL: DO-blocks: >30 keys -> SW004; key inexistente no devuelve fila; normalizacion `lower(btrim)`+DISTINCT; tenant deshabilitado sin filas; columnas minimas. (SPC Keys validas, Key inexistente, Mas de 30 keys, Tenant deshabilitado, Payload minimo)
- [x] 2.2 GREEN SQL: `supabase/migrations/20261218100000_rpc_productos_por_keys.sql` con `store_get_products_by_keys` (DEFINER STABLE, lee `store_catalog_groups`, GRANT anon/authenticated) + `supabase/rollback/20261218100000_rpc_productos_por_keys.down.sql`.
- [x] 2.3 [P] RED vitest `src/store/cartStore.test.ts`: `addMany` suma a existentes, clamp 500, tope 30 lineas (`overLimit`), `Agotado` -> `soldOut`, retorna `{added,merged,soldOut,overLimit}`. (SWO Agregar varios y sumar, Clamp de cantidad, Tope de 30 lineas, Producto Agotado; SRO Carrito con contenido, Carrito casi lleno)
- [x] 2.4 [P] RED vitest `storeService.getProductsByKeys` (mock RPC, un solo request) y `src/hooks/useReorder.test.ts`: cruza items x catalogo, precio actual, ausente/Agotado = no disponible, pedido de staff, nada disponible. (SRO Todo disponible, Precio cambio, Parcialmente disponible, Producto renombrado, Nada disponible, Pedido de staff)
- [x] 2.5 GREEN `storeService.getProductsByKeys` en `src/services/storeService.ts` y `addMany` en `src/store/cartStore.ts`.
- [x] 2.6 GREEN `src/hooks/useReorder.ts` + boton "Repetir pedido" en `OrderStatusList.tsx` (oculto si ningun item trae `productKey`), navegacion al carrito con `StoreNotice` listando no disponibles; i18n es/en.
- [x] 2.7 Verificacion S2.
- [x] 2.8 [MANUAL] Produccion: repetir un pedido completo (carrito con precios actuales); uno con producto agotado (aviso lista el faltante); con carrito ya lleno (tope 30); confirmar que el checkout sigue funcionando. — QA prod 2026-12-14 PASS

## S3 - Email en cliente + auto-vinculo + backfill (`20261222090000_*`, `20261222100000_*`)

- [x] 3.1 RED SQL: DO-blocks de `20261222090000_vinculo_cliente_cuenta.sql`: triggers con su WHEN; `prosrc` con `EXCEPTION WHEN OTHERS` y `teknergy.web_order_op`; escenarios sinteticos 1 candidato (con web Pending movido), 0, 2 ambiguo, invitado WhatsApp, staff, email sin confirmar, otro tenant, cuenta creada ya confirmada; error forzado no aborta el UPDATE de `auth.users`. (CAL Un candidato, Email sin confirmar, Ambiguos, Sin candidato, Invitado WhatsApp, Aislamiento, Cuenta de staff, Creada ya confirmada, Error interno, Merge con pedidos)
- [x] 3.2 GREEN SQL esquema: `customers.merged_into`, `customers.linked_at`, indice `idx_customers_email_link`, tabla `customer_account_links` (RLS sin politicas, REVOKE anon/authenticated).
- [x] 3.3 GREEN SQL `link_customer_to_auth_user` (algoritmo 9 pasos: lock advisory, marca `web_order_op` por fila, completar solo NULL, liberar S antes de asignar X, auditoria con `moved_order_ids`; REVOKE total). (CAL Merge con pedidos, Datos existentes preservados)
- [x] 3.4 GREEN SQL triggers `fn_link_customer_on_confirm` (nunca lanza) + `on_auth_user_confirmed_link` + `on_auth_user_created_link`; crear `supabase/rollback/20261222090000_vinculo_cliente_cuenta.down.sql`.
- [x] 3.5 `supabase/migrations/20261222100000_backfill_vinculo_cliente_cuenta.sql` (+ `.down.sql`, funcion interna `fn_backfill_link_customers`) idempotente: sub-bloque con EXCEPTION por cuenta, `source='backfill'`, RAISE NOTICE con conteos, DO-block que re-ejecuta y verifica idempotencia. (CAL Cuenta confirmada previa)
- [x] 3.6 [P] RED vitest `src/services/customerService.test.ts`: email se normaliza `lower(trim())`, `''` -> null, formato invalido rechazado. (CAL Guardar email, Email invalido)
- [x] 3.7 [P] RED vitest form de `CustomerListView` (~:643-784): campo Email, error de formato visible.
- [x] 3.8 GREEN `Customer` (+`email?`, `auth_user_id?`, `linked_at?`) en tipos, `customerService`, campo Email en `src/components/.../CustomerListView.tsx`; i18n es/en `customers.input_email` y error.
- [x] 3.9 Verificacion S3.
- [x] 3.10 [MANUAL] Produccion: (a) revisar en logs/NOTICE del push los conteos del backfill; (b) crear cliente con email en admin; (c) registrar y confirmar cuenta de tienda con ese email -> Mis pedidos muestra el historial; (d) cuenta sin confirmar no ve nada; (e) el alta/confirmacion de cuentas nuevas sigue funcionando y no hay errores en logs de Auth. — QA prod 2026-12-14 PASS (conteos NOTICE del backfill y logs de migracion NO verificados: sin acceso al dashboard; 0.2 logs sin verificar)

## S4 - Vinculo manual admin (`20261223090000_vinculo_manual_admin.sql`) [requiere S3]

- [x] 4.1 RED SQL: DO-blocks: vendedor -> 42501 en las 3 RPC; link y unlink son ida y vuelta exactos (pedidos, `deleted_at`, `auth_user_id`, `linked_at`); codigos CL001-CL008. (CAL Admin vincula, Vendedor no puede, Cuenta sin confirmar, Cliente de otro tenant, Invitado WhatsApp, Desvincular)
- [x] 4.2 GREEN SQL: `supabase/migrations/20261223090000_vinculo_manual_admin.sql` con `admin_preview_customer_link`, `admin_link_customer_to_store_account`, `admin_unlink_customer_store_account` (guarda `assert_internal_user` + admin/supervisor, GRANT authenticated) + `supabase/rollback/20261223090000_vinculo_manual_admin.down.sql`.
- [x] 4.3 [P] RED vitest `customerService.previewLink/linkStoreAccount/unlinkStoreAccount` (RPC mock, mapeo CLxxx -> clave i18n).
- [x] 4.4 [P] RED vitest `LinkStoreAccountModal` + `CustomerLinkControls` (2 pasos email -> preview -> confirmar; errores CLxxx), badge "Vinculado" si `linked_at`, boton oculto para vendedor.
- [x] 4.5 GREEN `customerService` (3 metodos), `useCustomerManagement`, `src/components/.../LinkStoreAccountModal.tsx`, badge y boton en `CustomerListView`; i18n es/en (incluye errores CLxxx).
- [x] 4.6 Verificacion S4.
- [x] 4.7 [MANUAL] Produccion como admin: vincular cliente con email de cuenta confirmada y ver el historial desde la cuenta; desvincular y comprobar que vuelve al estado anterior; como vendedor, el boton no aparece. — QA prod 2026-12-14 PASS

## S5 - Duplicar pedido admin (`20261221090000_resolver_duplicar_pedido.sql`) [independiente]

- [x] 5.1 RED SQL: DO-blocks: lote reemplazado resuelve al `active` con stock FIFO; `unavailable` nunca se revive; sin lote -> `resolved_product_id` NULL; suma por key; RLS: vendedor solo ve lo suyo. (AOD Lote reemplazado, Lote unavailable, Producto ya no existe)
- [x] 5.2 GREEN SQL: `supabase/migrations/20261221090000_resolver_duplicar_pedido.sql` (`resolve_order_for_duplicate`, SECURITY INVOKER, `tenant_id = get_auth_tenant_id()`) + `supabase/rollback/20261221090000_resolver_duplicar_pedido.down.sql`.
- [x] 5.3 RED vitest `orderStore`/`orderService`: `duplicateSpecificOrder` usa lote resuelto, `unitPrice = current_price`, sin descuentos de linea, conserva notas, devuelve `skipped`, ninguno disponible. (AOD Precio cambio, Producto ya no existe, Ninguno disponible)
- [x] 5.4 GREEN `orderService.resolveForDuplicate` y `duplicateSpecificOrder` en `src/store/orderStore.ts:191-208` (usa `getProductsByIds`, `skipped`).
- [x] 5.5 [P] GREEN toasts de omitidos en `src/hooks/useOrderActions.ts:351` y `CatalogView.tsx:209`; i18n es/en.
- [x] 5.6 Verificacion S5.
- [x] 5.7 [MANUAL] Produccion: duplicar un pedido viejo cuyo lote ya se agoto/reemplazo; confirmar precio actual, notas conservadas y toast con omitidos; como vendedor solo ver lo propio. — QA prod 2026-12-14 PASS
