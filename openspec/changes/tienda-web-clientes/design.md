# Design: Tienda web para clientes finales

> Actualizado 2026-11-27: flujo de despliegue solo por repo (push a main aplica `supabase/migrations`, sin staging ni SQL editor), migraciones autoverificables, fallback de transición B (lookup en `user_profiles`, nunca `user_metadata`) y auditoría estática de funciones DEFINER (A0.4).

> Nota de tamaño: este documento excede el presupuesto de 800 palabras de la skill. El orquestador pidió explícitamente SQL, diagramas, la lista de cambios archivo por archivo y el rollback. Todo lo que cabe en tabla va en tabla.

## Enfoque técnico

Hay 4 fases desplegables por separado (F0→F3). La seguridad vive en Postgres: las claims salen solo de `app_metadata`, y todo acceso público o de cliente pasa por RPCs `SECURITY DEFINER` que devuelven columnas mínimas. No se agrega ninguna policy anon ni de cliente sobre tablas admin. En el front, `App.tsx` queda como router delgado: `PublicApp` (lazy) atiende `/`, `/tienda/*` y `/cuenta/*`, y `AdminApp` (lazy, que es el `AppContent` actual) atiende el resto. Cada shell tiene su propio cliente Supabase.

## Hallazgos que cambian el diseño (verificados en el código)

| # | Hallazgo | Dónde | Consecuencia |
|---|----------|-------|--------------|
| H1 | `get_auth_roles()` devuelve `'vendedor'` cuando no hay rol | `20260317085921_critical_rl_recovery.sql` | La nueva versión devuelve `'{}'` |
| H2 | La policy `user_profiles_select_policy_v3` lee `user_metadata` directo | idem | Se reescribe con `get_auth_tenant_id()` |
| H3 | Un usuario puede cambiar su propio `user_profiles.role`: el guard se dropeó en `20260228031311` y la policy permite `auth.uid()=id` | robust_permission_system | Trigger guard antes de sincronizar el rol a `app_metadata` |
| H4 | `create_direct_order_atomic` confía en `p_tenant_id`/`p_seller_id`; `confirm_order_atomic` no valida el tenant; `fn_crear_notificacion` es DEFINER con EXECUTE por defecto | migraciones de pedidos y notificaciones | Hay que blindarlas en F0: un cliente de tienda autenticado podría abusar de ellas |
| H5 | El cliente admin (`detectSessionInUrl:true`) se instancia en TODA ruta. Cadena: `main→ErrorBoundary→logger→monitoringService→authService→supabaseClient` | `src/config/supabaseClient.ts` | Sin guard, capturaría el token de confirmación de la tienda |
| H6 | `inviteUserByEmail` no acepta `app_metadata`, e `invited_at` se setea DESPUÉS del INSERT | GoTrue | El trigger no puede distinguir una invitación de un signup público por metadata. Se resuelve con una tabla `staff_invitations` + nonce |
| H7 | El stock negativo está permitido (`check_stock_positive` se dropeó) | `20260317160000` | La aprobación valida el stock por su cuenta, con `FOR UPDATE` |

## Decisiones de arquitectura

| Decisión | Elegido | Descartado | Por qué |
|----------|---------|------------|---------|
| Fuente de claims | `raw_app_meta_data`, sincronizado desde `user_profiles` por trigger | Custom Access Token Hook | El hook depende de configurar el dashboard (no versionable en migraciones remotas), un fallo del hook bloquea TODOS los logins y suma latencia a cada refresh. El trigger es SQL versionado, testeable y reversible, y deja `user_profiles` como única fuente de verdad |
| Invitación vs signup | Tabla `staff_invitations` (email + nonce secreto, expira en 1 h) escrita por la edge function con service_role. El trigger exige email+nonce | Confiar en `user_metadata`; usar `invited_at` | `user_metadata` lo puede escribir cualquiera en un signUp. `invited_at` llega tarde (H6). El nonce no lo conoce un atacante |
| Signup de tienda | Por defecto, todo alta sin invitación válida es de tienda: crea un `customers` en el ÚNICO tenant con `store_enabled` y no crea `user_profiles` | Flag `signup_source` del cliente | El cliente no decide nada. En el peor caso obtiene un `customers` sin privilegios |
| Tenant de tienda | Índice único parcial: como máximo 1 tenant con `store_enabled=true` (v1) | Slug multi-tienda | El trigger resuelve el tenant sin ambigüedad. El multi-tienda está fuera de alcance |
| Acceso del cliente a sus datos | Solo RPCs (`store_get_my_account`, `store_list_my_orders`) | Policies `auth_user_id=auth.uid()` en tablas | Expone columnas mínimas y no toca las policies admin |
| Bandeja web para vendedores `own` | Policy SELECT específica `origin='web' AND status='Pending' AND seller_id IS NULL` + RPC `list_pending_web_orders()` con los datos de contacto | Ampliar las policies de `customers` | El vendedor `own` no ve un `customers` sin asignar. La RPC le da solo el contacto necesario. Al aprobar, se asigna `assigned_seller_id` |
| Lote del pedido (actualizado C1) | Reparto FIFO: la cantidad se parte entre los lotes activos del grupo con stock >= 1 y precio > 0, del mas antiguo (`entry_date NULLS LAST, created_at, id`) al siguiente; **un `order_items` por lote, al precio de ese lote**. Stock total del grupo < cantidad => se RECHAZA todo el pedido con un mensaje generico (SQLSTATE `SW001`, sin cantidades en mensaje/detalle/hint) | Un solo lote por producto; crear igual con el remanente en el ultimo lote | Decision final del usuario: el cliente nunca ve cuanto hay; la aprobacion (D2, con `FOR UPDATE`) sigue validando el stock real. `approve_web_order` suma por `product_id`, sirve sin cambio |
| Identificador público del producto | `product_key = md5(lower(name)\|caliber\|quality)` | El id del lote | El spec prohíbe exponer IDs de lote |
| Descuento de stock | Extender el trigger: `Draft→Approved` OR (`Pending→Approved` AND `origin='web'`) | Cualquier `Pending→Approved` | Puede haber pedidos legacy `Pending` internos (migrados de 'pendiente'), y no deben empezar a descontar |
| Notificación | Trigger `AFTER INSERT ON orders WHEN origin='web'` (F3) | Llamada dentro de la RPC | F2 y F3 se despliegan por separado; el trigger desacopla |
| Prefijo de chunks admin | `output.chunkFileNames` como función (`admin-[name]-[hash].js`) | `manualChunks` | `manualChunks` fusionaría todas las vistas admin en un solo chunk y rompería el lazy por vista. Es el mismo resultado ("prefijo + globIgnores") por un mecanismo más fino. **Se desvía del mecanismo literal aprobado** |
| Sesión de tienda | `storeSupabase`: `storageKey:'sb-teknergy-store'`, `flowType:'pkce'`, `detectSessionInUrl` solo en `/cuenta*`. El cliente admin pone `detectSessionInUrl:false` en `/cuenta*` | Un único cliente | Aísla las sesiones (H5). Con PKCE, el verifier vive solo en el storage de la tienda |
| Customer existente del admin con el mismo email | Siempre se crea uno nuevo (default aceptado), sin buscar por email | Vincular por email | Buscar por email filtraría la existencia y los datos de clientes internos |

## F0: secuencia de migraciones (bloquea F2)

| Orden | Archivo | Contenido |
|-------|---------|-----------|
| 0a | `20261127090000_endurecer_claims_app_metadata.sql` | (1) Tabla `staff_invitations` (RLS ON, sin policies, `REVOKE ALL` a anon/authenticated). (2) Trigger `guard_user_profiles_privileged_cols` BEFORE UPDATE: si cambia `role`, `tenant_id`, `is_active` o `status` y `auth.role()<>'service_role'` y (`NEW.id=auth.uid()` OR NOT `has_permission('usuarios','edit')`) → RAISE. (3) Trigger `sync_user_claims` AFTER INSERT/UPDATE OF role, tenant_id ON user_profiles → `UPDATE auth.users SET raw_app_meta_data = coalesce(..)\|\|{tenant_id, roles}`. (4) **Backfill**: `UPDATE auth.users u SET raw_app_meta_data = … FROM user_profiles p WHERE p.id=u.id AND p.tenant_id IS NOT NULL`. (5) `get_auth_tenant_id/get_auth_roles` leen `app_metadata`; si está vacío, **fallback B**: lookup en `public.user_profiles` por `auth.uid()`. NUNCA leen `user_metadata`. Roles sin default `'vendedor'` (devuelven `'{}'`). Son `SECURITY DEFINER`, `SET search_path = public, pg_temp`, `STABLE`. (6) Reescribir `user_profiles_select_policy_v3` con `get_auth_tenant_id()`. (7) Bloques DO de **autoverificación** (ver Estrategia de testing): catálogo + comportamiento con JWT simulados; cualquier fallo hace `RAISE EXCEPTION` y revierte toda la migración |
| 0b | `20261127100000_handle_new_user_ramificado.sql` | `tenants.store_enabled bool default false` + `UNIQUE INDEX … ((true)) WHERE store_enabled`. `customers.auth_user_id uuid UNIQUE NULL REFERENCES auth.users ON DELETE SET NULL`, `customers.email text`. Nuevo `handle_new_user` (ver abajo) |
| 0c | `20261129090000_blindar_rpcs_definer.sql` (timestamp movido: 0b ya estaba aplicada; implementada en A2, ver tasks) | Helper `assert_internal_user()`: RAISE si `get_auth_tenant_id()` es NULL o si no hay `user_profiles` activo. Se aplica a `create_direct_order_atomic` (además: `p_tenant_id=get_auth_tenant_id()`, `has_permission('pedidos','create')`) y a `confirm_order_atomic` (el pedido debe ser del tenant del caller). `REVOKE EXECUTE ON fn_crear_notificacion FROM PUBLIC, anon, authenticated`. Incluye la query de auditoría de DEFINER ejecutables por `authenticated`; su salida queda triada como checklist en tasks |
| 0d | `<timestamp posterior a 20261129090000>_retirar_fallback_user_profiles.sql` | Limpieza: elimina el fallback a `user_profiles` una vez que todos los usuarios internos tienen `app_metadata` (autoverificado en la propia migración). Ya no es una medida de seguridad (el hueco se cierra desde 0a), pero se mantiene como **gate de F2** para dejar las claims solo en el JWT |

**Fallback B (actualizado 2026-11-27)**: el fallback consulta `user_profiles` (fuente de verdad, solo editable por service_role o por un admin con `usuarios.edit`), NO la metadata que el usuario puede reescribir con `updateUser`. Por eso el hueco queda cerrado desde el minuto cero de 0a y no hace falta esperar ≥1 h. Cubre los access tokens emitidos antes del backfill (sin `app_metadata`) y cualquier usuario cuyo trigger de sync falle.

**Recursión de RLS**: las policies de `user_profiles` llaman a `get_auth_*`; si estas funciones consultaran `user_profiles` como INVOKER, dispararían esas mismas policies (recursión infinita). Por eso son `SECURITY DEFINER` (el dueño `postgres` tiene BYPASSRLS) con `search_path` fijo. El guard BEFORE UPDATE (H3) es lo que hace seguro confiar en `user_profiles`: sin él, un usuario podría escribir su propio `role` y el fallback se lo creería. El guard solo actúa con un JWT de usuario (`auth.uid() IS NOT NULL` y rol distinto de `service_role`); service_role, migraciones y GoTrue pasan.

**Edge functions**:
- `manage-users CREATE_USER` e `invite-employee`: insertan `staff_invitations` → reciben el `nonce` → `inviteUserByEmail(email,{data:{full_name, needs_password_change, invitation_nonce}})`. Si falla, borran la invitación. Luego hacen `updateUserById(id,{app_metadata:{tenant_id, roles}})` (redundante con el trigger, lo pide el spec). Se mantiene el upsert de `user_profiles`.
- `UPDATE_USER`: actualiza `user_profiles` (el trigger sincroniza) y además `app_metadata`. Deja de escribir roles en `user_metadata`.
- El retry de `invite-employee` (delete + re-invite) crea una invitación nueva.

**JWT y logout**: un cambio de rol se ve en el próximo refresh (≤1 h, igual que hoy). Para que sea inmediato, el listener `central-profile-sync` de `AdminApp` llama a `supabase.auth.refreshSession()` cuando cambia `role`. El kill-switch no cambia. El logout de la tienda usa `signOut({scope:'local'})` sobre `storeSupabase`, así que no toca la sesión admin. Riesgo detectado: `auth.admin.signOut(id,'global')` en `TOGGLE_ACTIVE` recibe un id donde la API espera un JWT. Hay que verificarlo; el baneo sí funciona.

### handle_new_user (sketch)

```sql
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_inv staff_invitations; v_store uuid;
BEGIN
  BEGIN
    UPDATE staff_invitations SET consumed_at = now(), consumed_by = NEW.id
     WHERE lower(email) = lower(NEW.email)
       AND nonce::text = NEW.raw_user_meta_data->>'invitation_nonce'
       AND consumed_at IS NULL AND expires_at > now()
    RETURNING * INTO v_inv;
    IF v_inv.id IS NOT NULL THEN            -- rama interna: datos de la invitación, NUNCA de la metadata
      INSERT INTO user_profiles(id, full_name, role, tenant_id, email, is_active, status)
      VALUES (NEW.id, v_inv.full_name, v_inv.roles, v_inv.tenant_id, NEW.email, true, 'PENDING')
      ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, tenant_id = EXCLUDED.tenant_id;
      -- sync_user_claims escribe app_metadata
    ELSE                                    -- rama tienda
      SELECT id INTO v_store FROM tenants WHERE store_enabled AND is_active;
      IF v_store IS NOT NULL THEN
        INSERT INTO customers(tenant_id, auth_user_id, email, business_name, contact_name, phone, address, department, municipality, status)
        VALUES (v_store, NEW.id, NEW.email,
          left(coalesce(nullif(btrim(NEW.raw_user_meta_data->>'full_name'),''), NEW.email),120),
          left(NEW.raw_user_meta_data->>'full_name',120), left(NEW.raw_user_meta_data->>'phone',20),
          left(NEW.raw_user_meta_data->>'address',300), left(NEW.raw_user_meta_data->>'department',60),
          left(NEW.raw_user_meta_data->>'municipality',60), 'activo')
        ON CONFLICT (auth_user_id) DO NOTHING;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'handle_new_user % : %', NEW.id, SQLERRM;  -- nunca bloquea el alta
  END;
  RETURN NEW;
END $$;
```

Si `customers.price_type` tiene un CHECK, el insert usa el default `'cliente'`. Un usuario creado a mano desde el dashboard sin invitación queda como cliente de tienda: los internos se crean SOLO por las edge functions (queda documentado).

## Auditoría estática de funciones SECURITY DEFINER (A0.4, 2026-11-27)

El equipo no puede correr `supabase/tests/sql/audit_definer_exec.sql` (no usa el SQL editor), así que la auditoría se hizo escaneando `supabase/migrations` (última definición de cada función con `SECURITY DEFINER`, 46 funciones). Limitaciones: no ve objetos creados fuera del repo ni privilegios cambiados en vivo; como Postgres da `EXECUTE` a `PUBLIC` por defecto y el repo casi no hace `REVOKE`, se asume que toda función DEFINER es invocable por `authenticated` (y `anon` donde no hay `REVOKE`). Las funciones `RETURNS trigger` no son invocables vía RPC.

| Función | Última migración | Riesgo | Acción en 0c |
|---------|------------------|--------|--------------|
| `create_direct_order_atomic` | `20260612100000_sequential_order_numbers` | ALTO: confía en `p_tenant_id`/`p_seller_id`/`p_customer_id`, sin permiso ni `search_path`. Crea pedidos `Approved` y borra Drafts en cualquier tenant | `assert_internal_user()`, `p_tenant_id = get_auth_tenant_id()`, `has_permission('pedidos','create')`, `search_path` |
| `confirm_order_atomic` | `20260625000000_confirm_order_for_update_lock` | ALTO: no valida tenant ni dueño del Draft; cualquier autenticado confirma Drafts ajenos | El pedido debe ser del tenant del caller + `assert_internal_user()` |
| `get_report_sellers` / `get_report_products` / `get_report_customers` | `20260504160000_...`, `20260318233600_...`, `20260318225000_...` | ALTO: `p_tenant_id` del caller, sin chequeo: lectura cross-tenant de BI | Forzar `p_tenant_id = get_auth_tenant_id()` y `has_permission('reportes','view')` |
| `get_dashboard_metrics` / `get_sales_trend` | `20260318200000_dashboard_rpc`, `20260318201000_sales_trend_rpc` | ALTO: `p_tenant_id`, `p_user_id` y `p_roles` vienen del caller (incluso decide la visibilidad admin) | Derivar tenant/rol/usuario de claims; rechazar si los parámetros difieren |
| `sync_inventory_catalog` | `20260331074000_inventory_replace_logic` | ALTO: valida el import contra `p_tenant_id` pero no contra el caller; borra/desactiva productos; sin `search_path` | `p_tenant_id = get_auth_tenant_id()` + `has_permission('inventario','edit')` + `search_path` |
| `fn_crear_notificacion` | `20260907170000_create_notificaciones` | ALTO: escribe notificaciones para cualquier `p_tenant_id`/`p_usuario_id`; `EXECUTE` por defecto | `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` (la llaman funciones DEFINER) |
| `fn_notificar_aprobadores_planilla` / `fn_notificar_preparador_y_admins_planilla` | `20260907380000_admin_copia_notificaciones_...` | ALTO: fan-out de notificaciones a un tenant arbitrario | Mismo `REVOKE` |
| `seed_default_permissions` | `20260716120100_planilla_roles_and_permissions` | MEDIO/ALTO: `p_tenant_id` del caller; puede resembrar `permission_matrix` de otro tenant (según su `ON CONFLICT`) | `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` (la llama el trigger de tenants) |
| `log_tech_error` | `20260324123345_add_tech_telemetry` | MEDIO: concedida a `anon`; acepta `p_tenant_id` arbitrario (spam/contaminación de telemetría) | Ignorar `p_tenant_id` si hay sesión; para `anon` guardar `NULL` |
| `increment_error_metrics` | `20260320231500_add_system_metrics` | BAJO/MEDIO: concedida a `authenticated`, sin `search_path`; contaminación de métricas de otro tenant | Usar el tenant de claims o restringir a `service_role` |
| `next_order_number` | `20260612100000_sequential_order_numbers` | BAJO: cualquier autenticado consume la secuencia (huecos de numeración) | `assert_internal_user()` |
| `check_access`, `check_order_access_v3`, `check_order_item_access(_v2)`, `check_access_to_order_items` | varias (`2026031x`) | BAJO: helpers de RLS que devuelven booleanos; `check_access` toma `p_owner_id` pero no filtra por tenant | Sin acción; se benefician de 0a. Revisar `check_access` si se expone |
| `has_permission`, `get_permission_scope`, `get_auth_role`, `get_user_tenant`, `get_bootstrap_data` | `20261124090000_...`, `20260316000004_...`, `20260221000001_...`, `20260324104821_...` | OK: derivan de `auth.uid()`/claims | 0a endurece las claims de las que dependen |
| `aprobar_y_cerrar_quincena`, `reabrir_quincena`, `rechazar_quincena`, `enviar_a_aprobacion` | `20260929100000_...`, `20260907210000_...`, `20260907380000_...` | OK: usan `auth.uid()`, `get_auth_tenant_id()` y roles | Sin acción; se benefician de 0a |
| `handle_new_user` | `20260504173000_...` | CRÍTICO (H6): confía en `raw_user_meta_data` | Resuelto en 0b |
| Triggers: `deduct_inventory_on_approval/_on_order`, `handle_order_item_inventory_change`, `handle_product_stock_update`, `recover_inventory_*`, `fn_capture_audit`, `fn_on_tenant_created`, `auto_assign_seller`, `protect_customer_reassignment`, `check_admin_profile_update`, `sync_user_status(_and_login)`, `log_auth_audit`, `log_custom_audit` | varias | BAJO: no invocables por RPC; algunos sin `search_path` | Opcional: `SET search_path`. `log_custom_audit` es función invocable con `auth.uid()`/tenant de claims: sin acción |

El script del scanner usado (heurístico) no se versiona; el resultado es esta tabla. La salida alimenta el alcance de 0c (tasks A2.2).

## Cambios de schema (F1–F3)

| Migración | Cambios |
|-----------|---------|
| `20261128090000_imagenes_productos.sql` (aplicada, B1.2; timestamp movido por el cambio de orden F1 antes de F0) | `products.image_url text NULL`. Bucket `product_images` (public, 2 MB, `image/jpeg,png,webp`). Policies en `storage.objects` (todas `TO authenticated`, acotadas a `bucket_id='product_images'` y a la carpeta `get_auth_tenant_id()`): INSERT con `has_permission('inventario','create') OR 'edit'`; UPDATE/DELETE con `'edit'`; SELECT solo del propio tenant (para upsert). **Desviación**: no hay policy SELECT para anon (la URL pública de un bucket público no pasa por RLS; así no se puede listar el bucket). Ruta: `{tenant_id}/{product_id}-{ts}.webp` |
| `20261128100000_rpcs_catalogo_tienda.sql` (B1.3) | `store_list_products`, `store_get_product` + función interna `store_catalog_groups(uuid)` (sin EXECUTE para anon/authenticated; evita el tope de 100 al buscar por `product_key`). Crea `tenants.store_enabled` + índice único parcial con `IF NOT EXISTS` (independiente de 0b). El estado es `Disponible` si `sum(available_quantity) > 0` sobre los lotes activos del grupo; precio/imagen del lote activo más antiguo con stock (o el más reciente si está agotado). `products` guarda un lote por fila (sin columna de costo en el esquema) |
| `20261208090000_pedidos_web_origen.sql` | `orders.origin text NOT NULL DEFAULT 'interno' CHECK (origin IN ('interno','web'))`. `ALTER seller_id DROP NOT NULL` + `CHECK (seller_id IS NOT NULL OR (origin='web' AND status IN ('Pending','Cancelled')))`. `orders.rejection_reason text`. Índice parcial `(tenant_id, created_at) WHERE origin='web' AND status='Pending'` |
| `20261208100000_rpc_store_create_order.sql` | `store_create_order`, `store_get_my_account`, `store_list_my_orders` |
| `20261215090000_aprobacion_pedidos_web.sql` (D1.2, implementada) | Trigger de stock extendido (`Draft->Approved` como siempre; `Pending->Approved` solo si `OLD.origin='web'`; un Pending interno legacy NO descuenta), `approve_web_order(uuid) RETURNS text`, `reject_web_order(uuid, text) RETURNS void`, `list_pending_web_orders() RETURNS jsonb`, policy `orders_select_web_pending` (web Pending sin vendedor, tenant propio, `has_permission('pedidos','view')`), trigger `trg_notificar_pedido_web` (AFTER INSERT, `origin='web'`), `store_list_my_orders` con columna `rejection_reason` al final (DROP + CREATE; mismos permisos), seed idempotente de `can_approve` solo admin/supervisor. **Desviaciones respecto del sketch**: (1) `list_pending_web_orders` exige `pedidos.can_approve` (no `view`): la bandeja es de quien aprueba; (2) el fan-out de `pedido_web` va a los usuarios activos con `pedidos.can_approve` (admin + supervisor, sigue la matriz), no a todos los de `can_view`; (3) NO se asigna `customers.assigned_seller_id` al aprobar (con aprobadores de scope `all` no aporta visibilidad y `protect_customer_reassignment` introduce incertidumbre); (4) errores por SQLSTATE: `42501` sin permiso/no interno, `WA001` estado invalido, `WA002` stock insuficiente (con producto/lote/cantidades: es personal), `WA003` motivo invalido (vacio, solo espacios/tabs/saltos, > 500), `WA004` inexistente/otro tenant; (5) el motivo solo se expone al cliente si el pedido esta `Cancelled` |
| `20261215100000_bloqueo_pedidos_web_pending.sql` (D1.5, implementada) | Triggers `aa_guard_pedido_web_orders` / `aa_guard_pedido_web_items` (BEFORE INSERT/UPDATE/DELETE, por fila) con `fn_guard_pedido_web_pending()` (SECURITY INVOKER) y helper `fn_pedido_web_bloqueado(uuid)` (DEFINER, boolean). Un `origin='web' AND status='Pending'` solo cambia por `approve_web_order`/`reject_web_order`. Error `WA005`. Bypass: `current_user` NO es rol de API (anon/authenticated/service_role/authenticator) **y** `teknergy.web_order_op` = id del pedido (la fijan approve/reject con `set_config(...,true)` y la limpian); la creacion (INSERT por `store_create_order`) solo exige no ser rol de API. Razonamiento de seguridad completo en el encabezado de la migracion |
| `20261216090000_dashboard_ventas_solo_confirmadas.sql` (QA D2, implementada) | `get_dashboard_metrics` y `get_sales_trend` (CREATE OR REPLACE, misma firma/SECURITY DEFINER/search_path/GRANTs): una venta es solo `Approved \| In Preparation \| Delivered` (antes `!= 'Draft'` y `NOT IN ('Draft','Cancelled')`, que contaban Pending y Cancelled). Cambia ventas/pedidos de hoy y ayer (la comparativa usa la misma regla), top productos, top clientes y la serie de tendencia; `pending_orders` conserva su significado. Los `get_report_*` NO se tocan (siguen incluyendo Pending: candidatos). Rollback restaura la definicion de `20261129090000` |

**Regla para todas las funciones nuevas**: `SECURITY DEFINER SET search_path = public, pg_temp`, después `REVOKE ALL ON FUNCTION … FROM PUBLIC, anon, authenticated` y `GRANT EXECUTE` explícito. El catálogo va a `anon, authenticated`; el resto solo a `authenticated`.

## Contratos RPC

```sql
store_list_products(p_tenant_id uuid, p_search text DEFAULT NULL, p_limit int DEFAULT 48, p_offset int DEFAULT 0)
  RETURNS TABLE(product_key text, name text, caliber text, quality text, price numeric, image_url text, availability text)
-- WHERE t.store_enabled AND p.status='active' GROUP BY name,caliber,quality;
-- price/image de la fila más antigua con stock>0 (o la más reciente si está agotado);
-- availability = CASE WHEN sum(available_quantity)>0 THEN 'Disponible' ELSE 'Agotado' END; limit acotado a 1..100
store_get_product(p_tenant_id uuid, p_product_key text) RETURNS same row (0 filas si no existe o la tienda está deshabilitada)

store_create_order(p_items jsonb, p_notes text DEFAULT NULL) RETURNS TABLE(order_id uuid, order_number text, total numeric)
store_get_my_account() RETURNS TABLE(contact_name text, phone text, address text, department text, municipality text, email text)
store_list_my_orders() RETURNS TABLE(order_number text, status text, total_amount numeric, created_at timestamptz, items jsonb)
list_pending_web_orders() RETURNS jsonb      -- has_permission('pedidos','view'); incluye contacto e ítems
approve_web_order(p_order_id uuid) RETURNS text
reject_web_order(p_order_id uuid, p_reason text) RETURNS void
```

### store_create_order (implementado en C1, `20261208100000_rpc_store_create_order.sql`)

```sql
-- SECURITY DEFINER, search_path fijo, EXECUTE solo authenticated (anon/PUBLIC sin EXECUTE)
-- 1. auth.uid() NULL                    -> 42501 auth_required
-- 2. existe user_profiles(auth.uid())   -> 42501 forbidden            (personal interno no compra por la tienda)
-- 3. customers.auth_user_id=auth.uid(), activo, no borrado, tenant store_enabled e is_active
--                                       -> si no, SW008 store_unavailable   (tenant y cliente salen de ESA fila)
-- 4. auth.users.email_confirmed_at      -> si no, SW007 email_unconfirmed
-- 5. pg_advisory_xact_lock(cliente); >= 3 pedidos Pending web del cliente -> SW006 too_many_pending
-- 6. payload: array 1..30 (SW005 vacio/no-array/NULL/elemento no objeto/product_key vacio o repetido; SW004 > 30);
--    quantity numerica entera 1..500 (SW003). Solo se leen product_key y quantity; price/tenant/cliente/vendedor se ignoran
-- 7. por item, FIFO sobre products (tenant del cliente, status='active', price>0, available_quantity>=1,
--    md5(lower(name)|caliber|quality)=product_key, ORDER BY entry_date NULLS LAST, created_at, id):
--    toma min(restante, floor(stock)) de cada lote al precio del lote. Si queda restante:
--      grupo inexistente/inactivo/otro tenant -> SW002 product_unavailable
--      stock total insuficiente               -> SW001 'No hay suficiente disponibilidad de <producto>, probá con una cantidad menor'
--                                                (DETAIL = solo el nombre; sin cantidades; se rechaza TODO el pedido)
-- 8. recien validado todo: nextval('order_number_seq') (formato PED-YYYYMMDD-NNNN, el de next_order_number; esa funcion exige
--    personal interno, por eso la RPC usa la secuencia directa). Los rechazos no consumen numero.
-- 9. INSERT orders (Pending, origin 'web', seller_id NULL, total calculado en servidor, notas <= 500) + 1 order_items por lote.
--    NO descuenta stock: el trigger solo actua con Approved. RETURNS (order_id, order_number, total)
```

**Codigos de error** (el front mapea por SQLSTATE a `store.errors.*`; el mensaje de la base nunca se muestra salvo SW001, que es generico): `42501` auth_required / forbidden, `SW001` insufficient_availability, `SW002` product_unavailable, `SW003` invalid_quantity, `SW004` too_many_items, `SW005` invalid_items, `SW006` too_many_pending, `SW007` email_unconfirmed, `SW008` store_unavailable.

`store_get_my_account()` y `store_list_my_orders()` leen solo la fila ligada a `auth.uid()` (42501 para anon/personal; 0 filas si no hay cliente). Los items del pedido se agrupan por producto (nombre, calibre, calidad, cantidad, precio unitario promedio, total de linea): no se exponen lotes ni ids.

### approve_web_order (sketch)

```sql
  IF get_auth_tenant_id() IS NULL OR NOT has_permission('pedidos','approve') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_o FROM orders WHERE id=p_order_id AND tenant_id=get_auth_tenant_id() FOR UPDATE;   -- evita la doble aprobación
  IF NOT FOUND OR v_o.origin<>'web' OR v_o.status<>'Pending' THEN RAISE EXCEPTION 'invalid_state'; END IF;
  PERFORM 1 FROM products WHERE id IN (SELECT product_id FROM order_items WHERE order_id=p_order_id)
    ORDER BY id FOR UPDATE;                                   -- orden determinístico, sin deadlocks
  IF EXISTS (SELECT 1 FROM (SELECT product_id, sum(quantity) q FROM order_items WHERE order_id=p_order_id GROUP BY 1) i
             JOIN products p ON p.id=i.product_id WHERE p.available_quantity < i.q OR p.status<>'active')
    THEN RAISE EXCEPTION 'insufficient_stock'; END IF;        -- toda la transacción se revierte, sin cambios parciales
  UPDATE orders SET status='Approved', seller_id=auth.uid() WHERE id=p_order_id;   -- el trigger descuenta
  UPDATE customers SET assigned_seller_id=auth.uid() WHERE id=v_o.customer_id AND assigned_seller_id IS NULL;
```

Trigger de stock: `IF NEW.status='Approved' AND (OLD.status='Draft' OR (OLD.status='Pending' AND NEW.origin='web'))`, más `SET search_path`. Notificación: el trigger hace fan-out con `fn_crear_notificacion(tenant, up.id, 'pedido_web', …, NEW.id)` a cada `user_profiles` activo del tenant que cumpla `EXISTS permission_matrix(role_name = ANY(up.role), resource='pedidos', can_view)`.

## Flujos

```
Signup tienda
Visitante → RegisterForm → storeSupabase.auth.signUp({email,pw, options:{data:{full_name,phone,address…}, emailRedirectTo:/cuenta/confirmado}})
  GoTrue INSERT auth.users ─→ handle_new_user: sin invitación → customers(tenant store, auth_user_id)
  GoTrue → email de confirmación (si el email ya existe: respuesta ofuscada, sin INSERT ni segundo customer)
Click en el link → /cuenta/confirmado?code=… → PublicApp → storeSupabase (PKCE) exchangeCode → sesión 'sb-teknergy-store'
  (cliente admin: detectSessionInUrl=false en /cuenta* → no toca la URL; si el verifier no existe [otro dispositivo] → "Email confirmado, iniciá sesión")

Pedido
CartPage → CheckoutPage → storeService.createOrder(items{product_key,quantity}, notes)
  → rpc store_create_order (JWT del cliente) → valida/recalcula → orders Pending web + items
  → [F3] trg_notificar_pedido_web → notificaciones × usuarios con pedidos.view → Realtime → NotificationBell
Vendedor → /pedidos?origen=web (bandeja) → list_pending_web_orders → approve_web_order
  → lock order+lotes → check stock → Approved, seller=approver → trigger descuenta → cliente lo ve en /cuenta/pedidos
```

## Front

**Rutas** (`App.tsx`): `<Route element={<PublicApp/>}>` con `/`, `/tienda`, `/tienda/p/:productKey`, `/tienda/carrito`, `/tienda/checkout`, `/cuenta`, `/cuenta/registro`, `/cuenta/confirmado`, `/cuenta/pedidos` + `<Route path="*" element={<AdminApp/>}/>`. En `AdminApp`: el layout pierde `path="/"` y pasa a ser pathless; `index` se reemplaza por `/inicio`; los fallbacks y `Navigate to="/"` pasan a `/inicio`; `LoginView` respeta `location.state.from`. **Guards**: `StoreAuthGuard` (sin sesión de tienda → `/cuenta`). El `ProtectedRoute` actual no cambia: un cliente no tiene `user_profiles`, así que `getBootstrapData` devuelve `null` de forma explícita (hoy pasa por un TypeError accidental) → `/login`.

| Archivo | Acción | Descripción |
|---------|--------|-------------|
| `src/App.tsx` | Modify | Router delgado: PublicApp/AdminApp lazy, ReloadPrompt global |
| `src/AdminApp.tsx` | Create | El `AppContent` actual movido tal cual + `/inicio` + `refreshSession` cuando cambia el rol |
| `src/config/supabaseClient.ts` | Modify | `detectSessionInUrl: !isStorePath(location.pathname)` |
| `src/config/storeSupabaseClient.ts` | Create | Cliente de tienda (storageKey propia, pkce) |
| `src/config/storePaths.ts` | Create | `isStorePath()`, constantes de rutas |
| `src/config/brand.ts` | Modify | `CONTACT: { SALES_EMAIL:'ventas@teknergy.com' /* PLACEHOLDER */, SALES_PHONE:'50300000000' /* PLACEHOLDER */ }`. La landing usa solo `CONTACT`. `SUPPORT_EMAIL`/`PHONE_BODEGA` quedan para uso interno (PDF/WA) |
| `src/config/env.ts` (o en `storeService`) | Create | `VITE_STORE_TENANT_ID`, `VITE_STORE_CAPTCHA_ENABLED=false` |
| `src/services/storeService.ts` | Create | Wrappers de RPC + mapeo de errores (`too_many_pending`→clave i18n) |
| `src/services/storeAuthService.ts` | Create | signUp/signIn/signOut/session con `storeSupabase`; `captchaToken` opcional |
| `src/services/authService.ts` | Modify | `getBootstrapData` devuelve `null` si `data.error` |
| `src/services/orderService.ts` | Modify | Inserts con `origin:'interno'` explícito; `approveWebOrder`, `rejectWebOrder`, `listPendingWebOrders` |
| `src/services/productService.ts` + `storageService.ts` | Modify | `uploadProductImage(file)` (validación tipo/tamaño) + guardar `image_url` |
| `src/store/cartStore.ts` | Create | zustand + `persist` (`localStorage 'teknergy-cart-v1'`, version + migrate). Guarda `{productKey,name,price,imageUrl,qty}`. El precio es solo estimado |
| `src/store/storeSessionStore.ts` | Create | Sesión del cliente (onAuthStateChange de `storeSupabase`) |
| `src/ui/features/store/PublicApp.tsx` | Create | Shell: `StoreHeader` + `<Outlet/>` + `StoreFooter`, sin bootstrap admin |
| `src/ui/features/store/pages/*` | Create | `LandingPage`, `CatalogPage`, `ProductDetailPage`, `CartPage`, `CheckoutPage`, `AccountPage` (login), `RegisterPage`, `EmailConfirmedPage`, `MyOrdersPage` (containers) |
| `src/ui/features/store/components/*` | Create | Presentacionales: `ProductCard`, `ProductGrid`, `AvailabilityBadge`, `ProductImage` (placeholder), `QuantityStepper`, `CartLine`, `CartSummary`, `StoreHeader`, `StoreFooter`, `HeroSection`, `ContactSection`, `LoginForm`, `RegisterForm`, `OrderStatusList`, `CaptchaSlot` (no-op en v1) |
| `src/ui/features/store/hooks/*` | Create | `useCatalog`, `useProduct`, `useMyOrders` |
| `src/ui/features/orders/WebOrdersInbox.tsx` (+ ruta `/pedidos/web`) | Create | Bandeja con Aprobar/Rechazar (`ConfirmModal`) |
| `src/ui/features/orders/OrderListView.tsx` | Modify | Tab/link a la bandeja web + chip "Web" por `origin` |
| `src/ui/features/products/components/AddProductModal.tsx` | Modify | Campo de imagen (preview + placeholder) |
| `src/ui/layout/NotificationBell.tsx` | Modify | `pedido_web` → `/pedidos/web` (los demás tipos no cambian) |
| `src/ui/layout/MainLayout.tsx` | Modify | "Inicio" → `/inicio` |
| `src/ui/components/ProtectedRoute.tsx` | Modify | `Navigate to="/inicio"` |
| `vite.config.ts` + `pwa.config.ts` (nuevo) | Modify/Create | Opciones PWA extraídas para poder testearlas |
| `index.html` | Modify | `lang="es"`, título y descripción neutros/landing |
| `public/locales/{es,en}/common.json` | Modify | Namespace `store.*` + `orders.web.*` + `inventory.image.*` |
| `supabase/functions/manage-users/index.ts`, `invite-employee/index.ts` | Modify | Invitación + nonce + `app_metadata` |
| `supabase/rollback/*.down.sql` | Create | Un down por migración (convención nueva, se aplica a mano) |
| `supabase/tests/sql/*.test.sql` | Create | Verificación SQL (ver Testing) |
| `e2e/auth.spec.ts` | Modify | `toHaveURL(/\/inicio$/)` |
| `e2e/store.spec.ts` | Create | Landing anon, catálogo, redirect admin |

Estilos: tokens de `index.css` (primary `#172C6B`). Nada de `max-w-xs/sm/md/lg/xl`: se usan valores arbitrarios (`max-w-[72rem]`, `max-w-[24rem]`).

**PWA (`pwa.config.ts`)**:
```ts
export const isAdminModule = (id?: string|null) => !!id && /\/src\/(AdminApp|ui\/layout|ui\/features\/(?!store\/))/.test(id);
// vite.config: rollupOptions.output.chunkFileNames = (c) => isAdminModule(c.facadeModuleId) ? 'assets/admin-[name]-[hash].js' : 'assets/[name]-[hash].js'
manifest: { name: 'Teknergy', start_url: '/inicio', scope: '/', … }
workbox: { globPatterns: ['**/*.{js,css,html,ico,png,svg}'], globIgnores: ['**/admin-*.js','**/pdf-engine-*.js'],
  runtimeCaching: [{ urlPattern: /\/assets\/(admin|pdf-engine)-.*\.js$/, handler: 'CacheFirst',
    options: { cacheName: 'admin-chunks', expiration: { maxEntries: 200, maxAgeSeconds: 2592000 } } }],
  navigateFallback: 'index.html', navigateFallbackDenylist: [/^\/api\//], cleanupOutdatedCaches: true, clientsClaim: true, skipWaiting: true }
devOptions: { enabled: false }
```

**i18n** (es/en, en ambos archivos): `store.nav.{catalog,cart,account,staffLogin}`, `store.landing.{heroTitle,heroSubtitle,cta,contactTitle}`, `store.catalog.{search,empty,available,soldOut,addToCart,price}`, `store.cart.{title,empty,estimatedTotal,priceNote,checkout,remove}`, `store.checkout.{notes,cashOnDelivery,deliveryTo,submit,success}`, `store.account.{login,register,logout,email,password,fullName,phone,address,department,municipality,checkEmail,emailConfirmed,confirmOtherDevice}`, `store.orders.{title,empty,status.{Pending,Approved,InPreparation,Delivered,Cancelled}}`, `store.errors.{auth_required,email_unconfirmed,store_unavailable,too_many_pending,product_unavailable,invalid_quantity,too_many_items,generic}`, `orders.web.{inbox,approve,reject,rejectReason,insufficientStock,originWeb}`, `inventory.image.{label,invalidType,tooLarge,uploadError}`, `notifications.pedido_web.title`.

## Estrategia de testing (Strict TDD)

| Fase | Capa | Qué | Cómo |
|------|------|-----|------|
| F0 | SQL | Claims, fallback, escalada por updateUser, guard de `role`, sync, ramas de `handle_new_user` (invitación válida, nonce incorrecto, metadata maliciosa, fallo → alta OK), RPCs blindadas | **Migraciones autoverificables** (no hay staging, ni SQL editor, ni Supabase local): cada migración va en `BEGIN; … COMMIT;` y antes del `COMMIT` un `DO` de assertions con `RAISE EXCEPTION` + mensaje claro. Parte catálogo (`pg_proc`, `pg_policies`, `pg_trigger`, privilegios) y parte comportamiento: JWT simulados con `set_config('request.jwt.claims', …, true)`, `SET LOCAL ROLE authenticated`, sobre datos reales o fixtures que viven dentro de un sub-bloque con excepción centinela (`ZZ001`) que Postgres revierte (sin dejar filas, sin side effects fuera de la transacción). Si falla algo, TODA la migración se revierte y la BD queda igual. `supabase/tests/sql/f0_claims.test.sql` se conserva como referencia/documentación de los escenarios (ACH-xx); no es el mecanismo de verificación. Además, las migraciones se validaron fuera del repo contra un Postgres 16 desechable (podman) con stubs de `auth`, incluyendo mutaciones que confirman que las assertions fallan cuando deben |
| F0 | Unit | `authService.getBootstrapData` devuelve null ante `{error}`; edge functions: helper puro `buildInvitePayload` | vitest con supabase mockeado |
| F1 | SQL | Payload sin columnas internas, agrupación, Agotado, tienda deshabilitada, anon SELECT directo = 0, storage cross-tenant | `f1_catalog.test.sql` (`SET LOCAL role anon`) |
| F1 | Unit/Integración | `isAdminModule`, opciones PWA (`globIgnores`, `start_url`, `devOptions`), `isStorePath`, ruteo (`/` → PublicApp sin llamar a `getBootstrapData`; `/inventario` → AdminApp), `ProductCard`/`AvailabilityBadge`/placeholder, validación de la imagen | vitest + RTL con lazy mockeado y `vi.mock('services/authService')` para asertar 0 llamadas |
| F2 | SQL | Todas las validaciones de `store_create_order` (vacío, 0/-1/1.5, máximos, duplicado, otro tenant, agotado, precio manipulado, lote más antiguo, sin descuento de stock, límite de Pending, no confirmado) | `f2_web_orders.test.sql` |
| F2 | Unit | `cartStore` (agregar, bloquear agotado, persistencia y migración), `storeService` (mapeo de errores), `storeAuthService` (usa `storeSupabase`, logout `local`), clientes con storageKeys distintos | vitest |
| F3 | SQL | Aprobación OK/stock insuficiente/doble aprobación/sin permiso/cliente, trigger Draft→Approved sin cambios, legacy Pending interno no descuenta, policy `own` vs cross-tenant, fan-out 3 de 4, aislamiento de tenant. Concurrencia: dos sesiones del SQL editor con `BEGIN` manual (paso documentado) | `f3_approval.test.sql` |
| F3 | Unit | `NotificationBell` enruta `pedido_web`, `WebOrdersInbox` (aprobar/rechazar/error de stock) | vitest + RTL |
| Todas | E2E | Regresión admin (los specs existentes, con `/inicio`), landing/catálogo anon, redirect de admin anon | Playwright contra el entorno `e2e.env` |

## Despliegue y rollback

Flujo (actualizado 2026-11-27): todo cambio de BD viaja por el repo; un push a `main` aplica `supabase/migrations` automáticamente (integración GitHub de Supabase). No hay staging, no hay Supabase local y el equipo no usa el SQL editor.

1. Se trabaja en la rama `feat/tienda-web-clientes`; se mergea a `main` **por fase/batch**. Nunca se edita una migración ya aplicada (se corrige hacia adelante con una nueva).
2. Cada migración es idempotente-segura (`CREATE OR REPLACE`, `IF NOT EXISTS`, `DROP … IF EXISTS`), no depende de pasos manuales y se autoverifica (si falla, no se aplica nada).
3. Rollback = migración hacia adelante preparada en `supabase/rollback/*.down.sql` (NO en `migrations/`), que se copia a `migrations/` con timestamp nuevo solo si hace falta. También autoverificable.
4. **Smoke check manual post-merge** (lo hace una persona, no es SQL): entrar a la demo como admin, ver el menú completo, abrir inventario/pedidos. Si algo falta, usar el rollback.

Orden de fases: F0 (0a → 0b → 0c, deploy de edge functions, 0d) → F1 (migraciones, luego front) → F2 (migraciones; `store_enabled=true` y "Confirm email" ON en el dashboard; Redirect URLs `+/cuenta/confirmado`; recién ahí el front) → F3.

**Acoplamiento 0b ↔ edge functions**: tras 0b, `handle_new_user` solo crea perfil con invitación en `staff_invitations`. `manage-users` (CREATE_USER) hace su propio upsert de `user_profiles` y sigue funcionando; `invite-employee` depende hoy de que el trigger cree el perfil y dejaría de crearlo hasta A2.4 (edge function actualizada y desplegada). Recomendación: mergear 0a primero y 0b junto con A2.4, o aceptar que "invitar empleado" por `invite-employee` queda roto en la demo entre ambos.

| Fase | Rollback (migración hacia adelante preparada en `supabase/rollback/*.down.sql`, se copia a `migrations/` con timestamp nuevo; ya implementados 0a/0b, autoverificables y probados en round-trip) |
|------|------------------------------------------|
| 0a | Restaurar `get_auth_*` y la policy v3 originales (texto copiado), drop de los triggers guard/sync y de `staff_invitations`. `app_metadata` se deja (inocuo) |
| 0b | Restaurar `handle_new_user` original; `store_enabled=false`; las columnas nullable pueden quedar |
| 0c | Restaurar las definiciones previas de las RPCs (no recomendado) |
| 0d | Reaplicar la versión con fallback a `user_profiles` |
| QA D2 (`20261216090000`) | `supabase/rollback/20261216090000_dashboard_ventas_solo_confirmadas.down.sql`: restaura exactamente `get_dashboard_metrics` y `get_sales_trend` de `20261129090000` (ventas = todo lo que no es Draft / Cancelled). Autoverificable e idempotente |
| D1.5 (`20261215100000`) | `supabase/rollback/20261215100000_bloqueo_pedidos_web_pending.down.sql`: quita triggers y funciones del bloqueo. Va ANTES que el down de D1.2 |
| D1.2 (`20261215090000`) | `supabase/rollback/20261215090000_aprobacion_pedidos_web.down.sql`: restaura el trigger de stock original y `store_list_my_orders` sin `rejection_reason`. ABORTA si el bloqueo D1.5 sigue instalado o si hay pedidos web Pending (sin `approve_web_order` un Pending->Approved manual no descontaria stock). El seed de `can_approve` no se revierte (filas identicas al seed por defecto) |
| F1/F2/F3 | Revert del front en Vercel; `DROP FUNCTION` de las RPCs nuevas; restaurar el trigger de stock. Para volver `seller_id` a NOT NULL: antes aprobar/cancelar o asignar los web Pending |

## Preguntas abiertas

- [ ] ¿Partir la cantidad entre lotes cuando el lote más antiguo no alcanza? Hoy la aprobación falla y el vendedor rechaza.
- [ ] ¿Qué roles reciben `pedidos.can_approve`? El seed solo cubre admin/supervisor; vendedor queda a criterio del admin en RoleMatrix.
- [ ] Valores reales de `CONTACT` en `brand.ts` (por ahora placeholders).
- [x] ~~Verificar en staging la query de auditoría de DEFINER~~ Reemplazado: auditoría estática de `supabase/migrations` (ver sección siguiente); 0c cubre las funciones listadas. Pendiente de confirmar en vivo solo si el equipo crea objetos fuera del repo.

---

<!-- BATCH E: agregado 2026-12-02. Todo lo anterior (F0–F3, Batches A–D) queda igual. Esta sección es autocontenida. -->

# Batch E: pedidos por WhatsApp (design)

Fuentes: `proposal.md` § Batch E (vinculante), `explore-whatsapp.md` (hallazgos con archivo:línea) y la decisión del usuario del 2026-12-02 sobre el módulo Clientes. Todo lo que se cita con archivo:línea se verificó en el código el 2026-12-02 (HEAD `4a68665`).

## E.0 Resumen

Un botón "Pedir por WhatsApp" en el carrito hace dos cosas: (1) crea un pedido `Pending` con `origin='web'` y `channel='whatsapp'` que entra a la bandeja D2 sin cambios, y (2) abre `wa.me/<número de la tienda>` con el pedido escrito. Hay dos entradas al mismo pipeline:

| Quién | Entrada | Identidad | Anti-abuso |
|-------|---------|-----------|------------|
| Cliente con sesión | `store_create_order(p_items, p_notes, p_channel => 'whatsapp')` (RPC existente, un parámetro nuevo con default) | `auth.uid()` → `customers.auth_user_id` (igual que C1) | Lo de C1: email confirmado, 3 Pending por cliente |
| Invitado | `POST /functions/v1/store-guest-order` (Edge Function) → `store_create_guest_order(...)` con service_role | Cliente invitado `source='whatsapp'`, uno por `(tenant, teléfono normalizado)` | Turnstile (server-side), honeypot, 3 Pending por teléfono, techo por tenant, RPC sin GRANT a anon/authenticated |

Las dos entradas delegan la validación de ítems, el reparto FIFO, el precio del servidor, el número `PED-` y los INSERT a una única función interna `store_place_order_internal` (sin GRANT a nadie).

## E.1 Decisiones de arquitectura (Batch E)

| # | Decisión | Elegido | Descartado | Por qué |
|---|----------|---------|------------|---------|
| E-D1 | Cómo marcar el pedido WhatsApp | `orders.channel` (`'tienda'`\|`'whatsapp'`), `origin` sigue en `'web'` | `origin='whatsapp'` | ~15 sitios SQL y las autoverificaciones de D1/D2 comparan el literal `origin = 'web'` (`20261215090000_aprobacion_pedidos_web.sql:552,570`; guard `20261215100000_bloqueo_pedidos_web_pending.sql:97,103,110`). Con `channel` no se toca ninguno |
| E-D2 | Marca del invitado | `customers.source text NULL CHECK (source IN ('whatsapp'))`; NULL = cualquier otro cliente | `source NOT NULL DEFAULT 'interno'` con valores `interno/tienda/whatsapp`; `is_guest boolean` | Con NOT NULL habría que backfillear y tocar `handle_new_user` (rama tienda, `20261127100000_handle_new_user_ramificado.sql:84-103`) para que no etiquete mal los signups. NULL-able no toca nada existente y se puede ampliar el CHECK después |
| E-D3 | Búsqueda del invitado por teléfono | Índice único parcial por expresión `(tenant_id, normalize_sv_phone(phone)) WHERE source='whatsapp' AND deleted_at IS NULL` | Columna generada `phone_normalized` STORED; índice no único | La expresión no reescribe la tabla ni cambia el tipo `Customer` del front. Único: el teléfono ES la identidad del invitado y además cierra la carrera de dos altas simultáneas |
| E-D4 | Datos del invitado que vuelve | Se reutiliza la fila SIN modificarla. Si el nombre o la dirección enviados difieren de los guardados, van como prefijo en `orders.notes` | Actualizar la fila del invitado; columna `orders.guest_contact jsonb` | Actualizarla permitiría que quien conozca un teléfono ajeno cambie la dirección que el staff ve en los Pending de la víctima (la bandeja lee `customers.address` en vivo: `20261215090000:285-293`). El mensaje de WhatsApp igual lleva nombre y dirección de ESE pedido. Así no hay columna nueva |
| E-D5 | El teléfono es de un cliente con cuenta o interno | Igual se crea o reutiliza un invitado APARTE | Rechazar y pedir login; asociar a la cuenta | Vinculante en la proposal: el flujo anónimo nunca toca clientes con cuenta. El índice solo cubre `source='whatsapp'`, así que no hay choque. El staff unifica a mano si hace falta |
| E-D6 | Lógica FIFO compartida | `store_place_order_internal(...)` SECURITY DEFINER, `REVOKE ALL` de PUBLIC/anon/authenticated/service_role | Duplicar ~100 líneas; función INVOKER | Una sola fuente de verdad. DEFINER mantiene `current_user` = dueño, que es lo que pide el guard D1.5 (ver E.5) |
| E-D7 | Canal del logueado | `store_create_order(p_items jsonb, p_notes text DEFAULT NULL, p_channel text DEFAULT 'tienda')` con `DROP` + `CREATE` en la misma transacción | RPC aparte `store_create_whatsapp_order`; `CREATE OR REPLACE` con 3 argumentos | `CREATE OR REPLACE` con otra lista de argumentos crea una SOBRECARGA, y PostgREST no resuelve `{p_items,p_notes}` entre las dos. Con DROP+CREATE en una sola migración atómica y el tercer parámetro con default, toda llamada existente (front `storeService.ts:193-211`, tests D1.5 `:345-349` posicionales) se comporta igual |
| E-D8 | Número de WhatsApp | `tenants.store_whatsapp text NULL CHECK (store_whatsapp ~ '^503[267][0-9]{7}$')`; lectura anon por `store_get_public_config(p_tenant_id)` y escritura por `set_store_whatsapp(text)` solo para admin | Tabla `store_settings`; constante en `brand.ts` | Proposal: hoy hay un solo ajuste. `tenants` tiene RLS FORCE (`20260323114500_fix_monitoring_grants.sql:23`) y no tiene policy anon, así que todo pasa por RPC DEFINER |
| E-D9 | Permiso para editar el número | `assert_internal_user()` + `'admin' = ANY(get_auth_roles())` (el mismo patrón de `20261015120000_...:52`) | `has_permission('config','edit')` | Proposal: "solo admin". La matriz es editable por tenant y podría darle `config.edit` a otros roles |
| E-D10 | Tenant del invitado | Lo resuelve el servidor: el único tenant con `store_enabled AND coalesce(is_active,true)` (índice único parcial, igual que `handle_new_user`). La RPC NO recibe tenant | Parámetro `p_tenant_id` validado | Un dato menos que validar. Hay como máximo un tenant con tienda |
| E-D11 | Turnstile | Verificación en la Edge Function (`siteverify`) con service_role y RPC sin GRANT a anon | Captcha de GoTrue + `signInAnonymously` | No habilita sign-ins anónimos (filas en `auth.users`) ni cambia la regla de email confirmado de C1 |
| E-D12 | Techo por tenant alcanzado | Respuesta `guest_rate_limited`, que el front trata como DEGRADADO: abre WhatsApp sin número de pedido | Tratarlo como error de negocio (mensaje y no abrir) | **Desviación menor de la proposal** (que dice "tope → mensaje"). El techo es un freno contra spam: si se dispara, el cliente legítimo NO es el atacante y no debe perder la venta. El tope POR TELÉFONO sí es error de negocio |
| E-D13 | Honeypot lleno | Respuesta `200 {ok:true, order_number:null}` sin crear pedido | Devolver error | No le avisa al bot. Si un humano lo llena por autocompletar, igual llega a WhatsApp (sin número) |
| E-D14 | Deploy de la Edge Function | Declararla en `supabase/config.toml` (lo despliega la integración GitHub de Supabase al hacer push a `main`, igual que A2.6), con fallback manual `supabase functions deploy` | GitHub Actions nuevo | No hay `.github/workflows` en el repo. A2.6 todavía no está tildada, así que la integración no está confirmada en la práctica: E5 verifica en el dashboard y, si no aparece, se usa el comando manual |

## E.2 Modelo de datos

### orders.channel

```sql
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'tienda';
ALTER TABLE public.orders ADD CONSTRAINT orders_channel_check     CHECK (channel IN ('tienda','whatsapp'));
ALTER TABLE public.orders ADD CONSTRAINT orders_channel_web_chk   CHECK (channel <> 'whatsapp' OR origin = 'web');
CREATE INDEX IF NOT EXISTS idx_orders_whatsapp_created ON public.orders (tenant_id, created_at) WHERE channel = 'whatsapp';
```
- PG ≥ 11 con default constante: el ADD COLUMN solo cambia metadata, sin reescribir la tabla. Los pedidos existentes (internos y web) quedan en `'tienda'`. Para un interno el valor no significa nada: el front muestra el chip solo con `channel='whatsapp'`.
- No interactúa con `orders_origin_check` ni con `orders_seller_required_chk` (`20261208090000_pedidos_web_origen.sql:39,47`) ni con `idx_orders_web_pending` (`:53-55`): son columnas independientes. `orders_channel_web_chk` impide un "whatsapp interno".
- El guard D1.5 bloquea un UPDATE de `channel` en un web Pending igual que el de cualquier otra columna (`:103`). Es correcto.

### customers.source + índice de invitados

```sql
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS source text NULL;
ALTER TABLE public.customers ADD CONSTRAINT customers_source_check       CHECK (source IN ('whatsapp'));
ALTER TABLE public.customers ADD CONSTRAINT customers_guest_no_account_chk CHECK (source IS DISTINCT FROM 'whatsapp' OR auth_user_id IS NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_guest_phone
  ON public.customers (tenant_id, public.normalize_sv_phone(phone))
  WHERE source = 'whatsapp' AND deleted_at IS NULL;
```
- Un invitado nunca puede quedar ligado a una cuenta. Si un cliente invitado se registra después, se crea su propio `customers` con cuenta (regla vigente de 0b), y el staff unifica a mano.
- Si el staff edita el teléfono de un invitado y choca con otro invitado, recibe un `23505` (error genérico del panel). Es aceptable y queda documentado.
- La RLS de `customers` no cambia (`20260318000000_robust_permission_system.sql:148-158`): el staff ve y edita invitados igual que cualquier cliente. El invitado no tiene vendedor asignado: `auto_assign_seller` solo asigna si el que llama tiene rol vendedor (`20260319110000_fix_multi_role_compatibility.sql:26`), y con service_role `get_auth_roles()` devuelve `'{}'`.

### tenants.store_whatsapp

```sql
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS store_whatsapp text NULL;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_store_whatsapp_chk CHECK (store_whatsapp ~ '^503[267][0-9]{7}$');  -- NULL pasa
```

| RPC | Firma | Seguridad | Comportamiento |
|-----|-------|-----------|----------------|
| `store_get_public_config` | `(p_tenant_id uuid) RETURNS TABLE(whatsapp_number text)` STABLE | DEFINER, `GRANT anon, authenticated` | 1 fila solo si `p_tenant_id` es el tenant con `store_enabled AND is_active`. Si no, 0 filas. Devuelve únicamente el número, que es público por naturaleza porque viaja en el link `wa.me`. Más adelante se pueden sumar columnas |
| `get_store_whatsapp` | `() RETURNS text` STABLE | DEFINER, `GRANT authenticated` | `assert_internal_user()` + admin. Devuelve el número del tenant del caller |
| `set_store_whatsapp` | `(p_number text) RETURNS text` | DEFINER, `GRANT authenticated` | `assert_internal_user()` + admin (si no, `42501`). `NULL` o vacío borra el número. Si no, `normalize_sv_phone(p_number)`; un NULL ahí da `SC001 invalid_whatsapp`. Devuelve el valor guardado |

## E.3 Normalizador de teléfono (SQL ↔ front)

Formato canónico: `503XXXXXXXX`. Son 8 dígitos SV que empiezan con 2, 6 o 7. El prefijo 503 es opcional en la entrada y se ignoran los separadores.

```sql
CREATE OR REPLACE FUNCTION public.normalize_sv_phone(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN d ~ '^[267][0-9]{7}$' THEN '503' || d END
    FROM (SELECT CASE WHEN length(x) = 11 AND left(x, 3) = '503' THEN substr(x, 4) ELSE x END AS d
            FROM (SELECT regexp_replace(p, '[^0-9]', '', 'g') AS x) s0) s1
$$;
-- EXECUTE: PUBLIC queda (es pura e inofensiva y la necesita el índice); no es DEFINER
```

Si `SET search_path` en una función usada por un índice da problemas de inlining, se quita el `SET` y se califica `pg_catalog.regexp_replace`. Se valida en podman.

Front: nuevo `normalizeSvPhone(input: string): string | null` en `src/utils/phoneUtils.ts` con las MISMAS reglas. `formatPhoneForDB` (`phoneUtils.ts:22-27`) NO se toca: la usan despachadores y no exige 2/6/7. **Contrato de consistencia**: una tabla de fixtures compartida aparece literal en el test vitest y en la autoverificación SQL:

| Entrada | Salida |
|---------|--------|
| `7777-7777`, `77777777`, `+503 7777 7777`, `503-7777-7777`, `(503) 77777777` | `50377777777` |
| `2222 3333` | `50322223333` |
| `6123-4567` | `50361234567` |
| `5777-7777` (empieza con 5), `1234567`, `777777777`, `50477777777`, `5031234567`, `''`, `abc` | NULL |

## E.4 Función interna compartida y refactor de store_create_order

### Contrato

```sql
store_place_order_internal(p_tenant uuid, p_customer uuid, p_items jsonb, p_notes text, p_channel text)
  RETURNS TABLE(order_id uuid, order_number text, total numeric)
-- SECURITY DEFINER, SET search_path = public, pg_temp
-- REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role   (sin GRANT: solo la llaman funciones DEFINER del mismo dueño)
```
- **Precondición** (la garantiza quien llama, NO la función): `p_tenant` y `p_customer` ya validados y el advisory lock tomado. La función confía en ellos. Por eso no se le da EXECUTE a nadie.
- **Contenido**: se mueve TAL CUAL el bloque de `20261208100000_rpc_store_create_order.sql`: validación del payload `:135-169` (SW005/SW004/SW003), FIFO `:171-212` (SW002/SW001 genérico con `DETAIL` = solo el nombre), número `PED-` `:214-216` (solo después de validar), notas `left(btrim, 500)` `:217`, `INSERT orders` `:219-223` agregando `channel = p_channel`, e `INSERT order_items` `:226-228`.
- `p_channel` NOT IN `('tienda','whatsapp')` da `SW009 invalid_channel`, antes que cualquier otra validación de payload.
- Los límites siguen siendo constantes de la función: 30 ítems, 500 unidades, 500 caracteres de notas.

### store_create_order (después de E)

```
DROP FUNCTION public.store_create_order(jsonb, text);
CREATE FUNCTION public.store_create_order(p_items jsonb, p_notes text DEFAULT NULL, p_channel text DEFAULT 'tienda')
  RETURNS TABLE(order_id uuid, order_number text, total numeric)   -- DEFINER, search_path fijo
  1. identidad: IDENTICO a :99-124 (42501 auth_required/forbidden, SW008, SW007)
  2. pg_advisory_xact_lock(hashtext('store_order:' || cust)) + tope 3 Pending web: IDENTICO a :126-133 (SW006)
  3. RETURN QUERY SELECT * FROM store_place_order_internal(v_tenant, v_cust, p_items, p_notes, coalesce(p_channel,'tienda'))
REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ... TO authenticated;
```
El orden de errores no cambia: identidad → tope → payload → FIFO. El `SW009` aparece solo si alguien manda un canal inválido; antes de E ese parámetro no existía. El tope de 3 Pending cuenta TODOS los web Pending del cliente, sin importar el canal (C1 `:128-130` no filtra canal). Es intencional: un logueado no duplica su cupo con el canal WhatsApp.

### Autoverificaciones de C1 que leen el cuerpo

Las de C1 (`:333-424`) corrieron cuando se aplicó C1 y no se vuelven a ejecutar en prod. En el replay de podman corren contra la definición de su época, así que no se rompen. La migración E1b trae sus PROPIAS verificaciones, equivalentes sobre la función nueva:
- `store_create_order`: existe UNA sola vez (sin sobrecarga), los argumentos son exactamente `p_items jsonb, p_notes text DEFAULT NULL::text, p_channel text DEFAULT 'tienda'::text`, DEFINER + search_path, `prosrc` contiene `auth.uid()`, NO contiene `user_metadata`/`app_metadata`, y los argumentos no matchean `tenant|customer|seller|price` (mismo regex que `:409`).
- `store_place_order_internal`: DEFINER, sin EXECUTE para anon, authenticated, service_role ni PUBLIC (vía `aclexplode`, como `:381-387`), `prosrc` sin `update products`, y el mismo dueño (`proowner`) que `store_create_order`.
- **Regresión de comportamiento**: se copia la tabla de casos de C1 `:557-742` (I1–I10, V1–V24, F1, H1–H3, L1, N1–N2, A1–A7, D1–D5, Z1–Z2), con llamadas de 2 argumentos sin cambios, y tiene que dar EXACTAMENTE los mismos SQLSTATE, mensajes y montos. Se agregan: `channel='tienda'` por default, `p_channel=>'whatsapp'` → `channel='whatsapp'`, `p_channel=>'x'` → SW009 sin pedido y sin consumir secuencia.

### Plan RED → GREEN (SQL)

1. **RED**: escribir los bloques `DO` de E1b (catálogo + regresión C1 + invitado + equivalencia + guard) y correrlos en podman contra la BD con C1/D1 aplicadas. Tienen que FALLAR: falta `p_channel`, falta la función interna, falta la RPC de invitado.
2. **GREEN**: implementar la extracción y las RPCs hasta que pasen.
3. **Mutaciones** (cada una tiene que hacer fallar la verificación):
   - dar `GRANT EXECUTE` de la interna o de la de invitado a anon/authenticated;
   - volver INVOKER la interna (el guard tiene que dar WA005);
   - quitar el advisory lock del invitado o subir el tope a 4;
   - hacer que el invitado actualice la fila existente;
   - dejar dos sobrecargas de `store_create_order`.

## E.5 Verificación crítica: el guard D1.5 y el INSERT del invitado

**Cómo pasa hoy `store_create_order`** (verificado):
- El guard es `fn_guard_pedido_web_pending()`, declarado SIN `SECURITY DEFINER`, o sea INVOKER (`20261215100000_bloqueo_pedidos_web_pending.sql:84-88`). Calcula `v_api := current_user = ANY ('anon','authenticated','service_role','authenticator')` (`:90-91`) y, en el `INSERT` de un `origin='web' AND status='Pending'`, rechaza solo si `v_api` (`:95-100`). En `order_items` hace lo mismo con `v_api AND fn_pedido_web_bloqueado(...)` (`:120-124`).
- `store_create_order` es `SECURITY DEFINER` (`20261208100000_rpc_store_create_order.sql:61`). Dentro de una DEFINER, `current_user` es el DUEÑO de la función (el rol de las migraciones, `postgres`). Un trigger INVOKER ve el `current_user` de la sentencia que lo dispara, que es el INSERT de `:219-223` y `:226-228` ejecutado como dueño. Entonces `v_api = false` y pasa.
- La propia autoverificación de D1.5 lo prueba: E1–E4 crean 3 pedidos reales por `store_create_order` como `authenticated` (`:343-354`), y el ataque a13 (INSERT directo de un web Pending) da WA005 también como `service_role` (`:378`, `:392`).

**Cómo pasa el invitado**:
- Cadena: Edge Function → PostgREST con la service_role key (rol de sesión `service_role`) → `store_create_guest_order` (DEFINER, `current_user` = dueño) → `store_place_order_internal` (DEFINER, mismo dueño) → INSERT. `current_user` = dueño, entonces `v_api = false` y pasa.
- **Consecuencias de diseño** (sin cambios en el guard):
  1. La RPC de invitado Y la función interna TIENEN que ser `SECURITY DEFINER` y tener el mismo dueño. Una INVOKER llamada por service_role daría WA005 porque service_role está en la lista `:90`. **Corrección (E1, validada en podman)**: la función INTERNA en modo INVOKER, llamada desde una DEFINER, igual corre con `current_user` = dueño y el guard pasa; no da WA005. Lo que la protege es la autoverificación de catálogo (`prosecdef`, `proowner`, ACL), no el guard.
  2. La Edge Function NUNCA escribe `orders` ni `order_items` directo con `.from(...).insert()`, porque daría WA005.
  3. Ambas cosas se autoverifican: catálogo (`prosecdef`, `proowner`) y comportamiento. Se llama la RPC de invitado como `SET LOCAL ROLE service_role` con claims `{"role":"service_role"}` y tiene que dar OK. Después, el pedido creado tiene que seguir bloqueado para UPDATE como service_role (WA005), y aprobar y rechazar siguen funcionando.

El guard no se toca.

## E.6 RPC de invitado

```sql
store_create_guest_order(p_name text, p_phone text, p_address text, p_items jsonb, p_notes text DEFAULT NULL)
  RETURNS TABLE(order_id uuid, order_number text, total numeric)
-- SECURITY DEFINER, SET search_path = public, pg_temp
-- REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ... TO service_role;
```

| Paso | Regla | Error |
|------|-------|-------|
| 1 | Tenant = `SELECT id FROM tenants WHERE store_enabled AND coalesce(is_active,true)` | `SW008 store_unavailable` |
| 2 | Nombre: se sacan los caracteres de control y se recortan espacios. Tiene que tener entre 2 y 120 caracteres | `SG001 invalid_name` |
| 3 | Teléfono: `normalize_sv_phone(p_phone)` no puede dar NULL | `SG002 invalid_phone` |
| 4 | Dirección: se limpia igual que el nombre y tiene que tener entre 5 y 300 caracteres | `SG003 invalid_address` |
| 5 | `pg_advisory_xact_lock(hashtext('store_guest_tenant:'||tenant))` y después `pg_advisory_xact_lock(hashtext('store_guest_phone:'||tenant||':'||phone))`, SIEMPRE en ese orden para evitar deadlocks | — |
| 6 | **Techo por tenant**: los pedidos `channel='whatsapp'` de clientes `source='whatsapp'` creados en los últimos 60 min tienen que ser < `c_guest_hourly_cap = 20`, Y los Pending abiertos de invitados < `c_guest_open_cap = 60` (se apoya en `idx_orders_whatsapp_created`) | `SG005 guest_rate_limited` |
| 7 | Invitado: `SELECT id FROM customers WHERE tenant_id=t AND source='whatsapp' AND auth_user_id IS NULL AND deleted_at IS NULL AND normalize_sv_phone(phone)=v_phone`. Si no existe, `INSERT (tenant_id, business_name=name, contact_name=name, phone=v_phone, address, status 'activo', source 'whatsapp')`. Si existe, NO se actualiza (E-D4). Un invitado con `status='inactivo'` también da SW008, porque el staff lo bloqueó | `SW008` si está inactivo |
| 8 | **Tope por teléfono**: los `origin='web' AND status='Pending'` del cliente invitado tienen que ser < 3 | `SG004 too_many_pending` |
| 9 | Notas: si existía y el nombre o la dirección difieren, se arman `'[Datos de este pedido] Nombre: … Dirección: … ' || p_notes` (la función interna trunca a 500) | — |
| 10 | `RETURN QUERY SELECT * FROM store_place_order_internal(t, cust, p_items, v_notes, 'whatsapp')` | SW001–SW005 |

- El orden del paso 6 antes del 8 es deliberado: cuando hay spam, el techo frena antes de buscar o crear filas.
- Todo es una sola transacción: un SW00x deshace también el alta del invitado.
- Las constantes se cambian con una migración nueva, igual que en C1. La notificación `pedido_web` sale sola por el trigger D1.2 (`:382`, `WHEN origin='web'`), con el nombre del invitado como `business_name`.

**Códigos nuevos** (familias): `SG001` invalid_name, `SG002` invalid_phone, `SG003` invalid_address, `SG004` too_many_pending (por teléfono), `SG005` guest_rate_limited, `SW009` invalid_channel, `SC001` invalid_whatsapp (config). SW001–SW008 mantienen su significado de C1.

## E.7 Edge Function `store-guest-order`

**Estructura**: la lógica pura va en `supabase/functions/_shared/guestOrder.ts`, sin APIs de Deno y con dependencias inyectadas. Se testea con vitest, como `invitePayload.test.ts`, que ya corre con el glob default. `supabase/functions/store-guest-order/index.ts` solo arma el cableado (`Deno.serve`, `createClient` con `SUPABASE_SERVICE_ROLE_KEY`, `fetch`). El `deno.json` se copia del de `invite-employee`.

`supabase/config.toml`:
```toml
[functions.store-guest-order]
enabled = true
verify_jwt = false          # la llama un visitante sin sesion (igual que invite-employee); la proteccion es Turnstile
import_map = "./functions/store-guest-order/deno.json"
entrypoint = "./functions/store-guest-order/index.ts"
```

**Request** `POST` `application/json`, como máximo 16 KB (si no, `413 payload_too_large`):
`{ name, phone, address, notes?, items: [{product_key, quantity}], turnstile_token, company_website }`. `company_website` es el honeypot.

**Pipeline** (`handleGuestOrder(req, deps)`):

| # | Paso | Falla |
|---|------|-------|
| 1 | `OPTIONS` → preflight. Solo se acepta `POST` | `405 method_not_allowed` |
| 2 | CORS: `Origin` tiene que estar en `ALLOWED_ORIGINS` (secreto, lista separada por comas). Se hace eco del origin permitido, `Vary: Origin` | `403 origin_not_allowed` (sin ACAO) |
| 3 | Tamaño y JSON válido; tipos básicos; ítems en array de 1 a 30. Esto es para rechazar rápido: la BD es la autoridad | `400 invalid_request` |
| 4 | Honeypot `company_website` no vacío | `200 {ok:true, order_number:null}` sin RPC (E-D13) |
| 5 | Turnstile: `POST https://challenges.cloudflare.com/turnstile/v0/siteverify` (form) con `secret=TURNSTILE_SECRET_KEY`, `response=token`, `remoteip` (de `cf-connecting-ip` o del primer `x-forwarded-for`) e `idempotency_key=crypto.randomUUID()`. Se exige `success === true`, `hostname ∈ TURNSTILE_ALLOWED_HOSTNAMES` y `action === 'guest_order'`. Timeout de 5 s | `403 captcha_failed`; si siteverify no responde o el secreto falta: `502/500 technical` |
| 6 | `rpc('store_create_guest_order', {...})` con service_role | Ver el mapeo |
| 7 | Log estructurado con `_shared/logger.ts`: sin teléfono completo (solo los últimos 4), sin token y sin secreto | — |

**Mapeo de errores** (contrato estable, `{ok:false, code, message}`, donde `message` es solo para logs y debugging porque el front traduce por `code`):

| Origen | HTTP | `code` | Front |
|--------|------|--------|-------|
| OK | 200 | — `{ok:true, order_number, total}` | abre WA con número |
| SG001/2/3 | 422 | `invalid_name` / `invalid_phone` / `invalid_address` | mensaje |
| SW005/SW004/SW003/SW002 | 422 | `invalid_items` / `too_many_items` / `invalid_quantity` / `product_unavailable` | mensaje |
| SW001 | 422 | `insufficient_availability` + `product` (= DETAIL, solo el nombre) | mensaje genérico con el producto |
| SG004 | 429 | `too_many_pending` | mensaje |
| SG005 | 429 | `guest_rate_limited` | **degradado**: abre WA sin número |
| SW008 | 503 | `store_unavailable` | mensaje |
| captcha | 403 | `captcha_failed` | mensaje + reset del widget |
| cualquier otro (`42501`, red, PostgREST, falta de config) | 500 | `technical` | degradado |

**Rate limiting**: no hay un store persistente en la Edge Function, así que no hay límite por IP en v1. El control lo dan Turnstile (un token de un solo uso, con vida de 300 s), el tope por teléfono y el techo por tenant en la BD. La IP solo viaja como `remoteip` a Cloudflare. El plan Free (500k invocaciones al mes) alcanza.

**Hostnames y previews**:
- Producción: `TURNSTILE_ALLOWED_HOSTNAMES=planillademosv.vercel.app,localhost`.
- Los previews de Vercel NO están cubiertos por defecto. En un preview, CORS o el hostname fallan y el front lo trata como degradado o `captcha_failed`.
- Para probar en un preview: agregar su alias estable de rama (`*-git-<rama>-*.vercel.app`) al widget, a `TURNSTILE_ALLOWED_HOSTNAMES` y a `ALLOWED_ORIGINS`.
- NO se usa `vercel.app` como comodín.

**Deploy y secretos**: se despliega con push a `main` (integración GitHub, E-D14). Fallback: `supabase functions deploy store-guest-order --no-verify-jwt --project-ref <ref>`. Secretos: `supabase secrets set TURNSTILE_SECRET_KEY=… TURNSTILE_ALLOWED_HOSTNAMES=… ALLOWED_ORIGINS=https://planillademosv.vercel.app,http://localhost:5173`. `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` los inyecta Supabase. Si falta un secreto, la función responde `500 technical` y el front degrada.

## E.8 Front: tienda

| Pieza | Archivo | Contrato |
|-------|---------|----------|
| Número de la tienda | `storeService.getStoreWhatsapp()` + hook `useStoreWhatsapp` | `store_get_public_config(STORE_TENANT_ID)`. Sin fila, con error o sin tenant da `null`, y el botón NO se muestra |
| Botón | `CartPage` (debajo de "Ir al checkout", visible con carrito no vacío y número) | Abre `WhatsAppOrderPanel` (modal) |
| Panel con sesión | `WhatsAppOrderPanel` (container) + `WhatsAppOrderForm` (presentacional) | Muestra nombre y dirección de `store_get_my_account` (solo lectura: el pedido usa la cuenta) + notas. Llama `createStoreOrder(items, notes, 'whatsapp')` (`storeService.ts:193-211` gana `channel` opcional → `p_channel`) |
| Panel invitado | idem | Nombre, teléfono (máscara `XXXX-XXXX`, valida con `normalizeSvPhone`), dirección, notas, honeypot `company_website` (oculto por CSS + `tabIndex=-1` + `autoComplete="off"` + `aria-hidden`), `CaptchaSlot`, link "¿Tenés cuenta? Iniciá sesión" |
| Servicio invitado | `storeService.createGuestOrder(input)` | `fetch(`${VITE_SUPABASE_URL}/functions/v1/store-guest-order`)` con headers `apikey` y `Authorization: Bearer <anon>`, timeout de 12 s (AbortController). Devuelve `classifyGuestOrderResult(...)` |
| Clasificador | `src/ui/features/store/whatsappOrderFlow.ts` (puro) | `{kind:'ok', orderNumber: string\|null}` \| `{kind:'business', i18nKey, product?}` \| `{kind:'degraded'}`. Degradado = red/timeout, 5xx, respuesta no-JSON, `technical`, `guest_rate_limited`, `origin_not_allowed`. Para el logueado: un `PostgrestError` con SQLSTATE SW00x/42501 es de negocio (mapa existente `storeService.ts:153-162` + SW009). Red o fetch fallido es degradado |
| Builder del mensaje | `src/utils/whatsappOrderMessage.ts` (puro) | `buildWhatsAppOrderText({orderNumber?, items[{name,caliber,quality,qty}], estimatedTotal, name?, address?}, labels)` y `buildWhatsAppOrderUrl(phone, text, {maxUrlLength = 1800})` |
| Captcha | `CaptchaSlot` (`src/ui/features/store/components/CaptchaSlot.tsx`, hoy NO-OP `:16-19`) | Props nuevas: `siteKey?`, `action`, `onToken`, `onExpire`, `onError`. Carga `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` una sola vez (lazy) y hace `turnstile.render(el, {sitekey, action, callback, 'expired-callback', 'error-callback'})`. Expone `reset()` por ref. Login y registro siguen usando `enabled` sin `siteKey`, así que su conducta no cambia |
| Env | `src/config/env.ts` + `.env.example` | `VITE_TURNSTILE_SITE_KEY`. Si falta, el panel invitado NO llama a la Edge Function: al confirmar degrada directo (abre WA sin número) y deja un `console.warn`. El logueado no se afecta. Para desarrollo local se usa la site key REAL (porque `localhost` está en el widget). Las claves de prueba de Cloudflare (`1x00000000000000000000AA`) solo sirven en tests o mocks: el secreto real de la Edge Function las rechaza |

**Formato del mensaje** (es; los labels vienen de i18n, `store.whatsapp.msg.*`; sin comillas dobles, según la convención ST-03 de `whatsappUtils.ts`):
```
Hola, quiero hacer este pedido.
Pedido: PED-20261202-0012
- 3 x Manzana Fuji (C1, Primera)
- 2 x Pera (C2, Segunda)
Total estimado: $64.00 (sujeto a confirmación)
Nombre: Ana Pérez
Dirección: Col. Escalón, calle 3
```
- **Límite**: se mide `encodeURIComponent(text).length + base` contra `maxUrlLength` (1800, con margen bajo el límite práctico de ~2000 de `wa.me`). El encabezado, el número, el total, el nombre y la dirección SIEMPRE quedan. Los ítems se agregan en orden mientras entren junto con la línea `y N productos más`. La dirección se trunca a 150 caracteres en el mensaje.
- Sin número de pedido (degradado), la línea `Pedido:` se omite y el resto queda igual.

**Flujo** (`useWhatsAppOrder`):
1. Validar en el front.
2. `await` crear el pedido.
3. Clasificar el resultado:
   - `ok`: vaciar el carrito, guardar `lastWhatsAppOrder` en `sessionStorage` (try/catch) y `window.location.assign(url)`.
   - `degraded`: NO vaciar el carrito, avisar con un toast "Te llevamos a WhatsApp; el pedido se confirma por chat" y `location.assign(url sin número)`.
   - `business`: mostrar el mensaje y NO navegar. Si es `captcha_failed`, `reset()` del widget.
4. Se usa `location.assign` (navegación en la misma pestaña) porque es seguro después de un `await` en iOS, a diferencia de `window.open`. Es el mismo patrón que `whatsappUtils.ts:122-124`. El botón queda deshabilitado mientras corre, para evitar el doble envío.
5. Si el widget de Turnstile no carga (`onError`, red o adblock), es degradado.

## E.9 Front: panel

| Pieza | Archivo | Cambio |
|-------|---------|--------|
| Ajuste del número | `src/ui/features/settings/SettingsView.tsx` (`/configuracion`, menú con `canView('config')`, `MainLayout.tsx:166-167`) | Sección "Tienda en línea → WhatsApp de la tienda", que se renderiza solo si el perfil tiene rol `admin` (el servidor igual lo exige). `InputField mask="phone"` con `formatPhoneForInput`, vista previa del link `https://wa.me/503…`, botón Guardar → `set_store_whatsapp` y botón Quitar → `NULL`. Servicio: `src/services/storeConfigService.ts` (`getStoreWhatsapp`, `setStoreWhatsapp`) |
| Bandeja | `20261215090000` `list_pending_web_orders` (`CREATE OR REPLACE`, misma firma `RETURNS jsonb`) | Suma `'channel', w.channel` y `customer.source`. `WebOrdersInbox.tsx` muestra el chip "WhatsApp" y, si `customer.source==='whatsapp'`, el aviso `orders.web.confirmByWhatsApp` ("Confirmá con el cliente por WhatsApp antes de aprobar"; es solo texto, sin lógica) |
| Lista y detalle | `OrderListView.tsx:510,683-684` y `OrderDetailView.tsx` | Chip "WhatsApp" (`orders.web.channelWhatsapp`) junto al chip Web cuando `order.channel==='whatsapp'`. `orderService.ts:47`: el tipo `Order` gana `channel: 'tienda'\|'whatsapp'`. El `select('*')` ya la trae |
| Clientes | `customerService.ts:28-32,52-72`, `useCustomerManagement.ts`, `CustomerListView.tsx` | `Customer.source?: 'whatsapp'\|null`. `CustomerFilters.hideGuests?: boolean`: si es true, `query.is('source', null)`. Toggle "Ocultar invitados" ACTIVO por defecto; el admin lo puede apagar. Badge "Invitado (WhatsApp)" cuando se muestran. El total paginado respeta el filtro |
| i18n es/en | `public/locales/{es,en}/common.json` | `store.whatsapp.{button,title,guestIntro,name,phone,address,notes,submit,sending,loginHint,captchaFailed,degraded,errors.{invalid_name,invalid_phone,invalid_address,too_many_pending,store_unavailable}}`, `store.whatsapp.msg.{header,order,total,more,name,address}`, `store.errors.invalid_channel`, `orders.web.{channelWhatsapp,confirmByWhatsApp}`, `customers.{guestBadge,hideGuests}`, `settings.storeWhatsapp.{title,label,help,preview,save,clear,saved,invalid,adminOnly}` |

`brand.ts` `CONTACT.SALES_WHATSAPP` deja de usarse para pedidos. `ContactSection` de la landing queda fuera de alcance y sigue igual.

## E.10 Migraciones (después de `20261216090000`)

| Orden | Archivo | Contenido | Autoverificación |
|-------|---------|-----------|------------------|
| E1a | `20261217090000_pedidos_whatsapp_modelo.sql` | `normalize_sv_phone`, `orders.channel` + 2 CHECK + índice, `customers.source` + 2 CHECK + `uq_customers_guest_phone`, `tenants.store_whatsapp` + CHECK, `store_get_public_config`, `get_store_whatsapp`, `set_store_whatsapp` | Catálogo: columnas, defaults, constraints, índice único parcial con su predicado, funciones DEFINER + search_path, GRANTs exactos (anon solo en `store_get_public_config`). Comportamiento: tabla de fixtures del normalizador (E.3); invitado duplicado por teléfono en otro formato da 23505; `source='whatsapp'` con `auth_user_id` es rechazado; `channel='whatsapp'` con origin interno es rechazado; config pública con tienda deshabilitada u otro tenant da 0 filas; `set_store_whatsapp` como admin OK, como vendedor y como cliente de tienda 42501, número inválido SC001, vacío borra |
| E1b | `20261217100000_pedidos_whatsapp_rpcs.sql` | `store_place_order_internal`, `store_create_order` (DROP+CREATE, 3 argumentos), `store_create_guest_order`, `list_pending_web_orders` (+channel, +source) | E.4 (catálogo + regresión C1 completa + canal) + invitado: alta, reuso por otro formato de teléfono, invitado inactivo SW008, teléfono de un cliente con cuenta → invitado aparte y la cuenta INTACTA (md5 antes/después), dirección distinta → fila intacta + prefijo en notas, 4.º Pending SG004, techo SG005 (fixture con 20 pedidos en la última hora), SG001/2/3, SW001 genérico sin dígitos, rechazos sin consumir secuencia y sin dejar invitado, anon y authenticated sin EXECUTE (42501). **Equivalencia**: el mismo carrito por cuenta y por invitado da los mismos `(product_id, quantity, unit_price)` y el mismo total. **Guard**: OK como service_role, después UPDATE del pedido invitado como service_role da WA005, `approve_web_order` lo aprueba y descuenta stock una sola vez, `list_pending_web_orders` devuelve `channel='whatsapp'` y `source='whatsapp'`. Secuencia restaurada con comparar-y-restaurar (patrón C1 `:790-800`) |

Las dos migraciones usan `BEGIN; … COMMIT;`, sub-bloque con centinela `ZZ001` y fixtures `zz*`. Si cualquier falla dispara `RAISE`, se hace rollback total (convención F0).

**Rollbacks** (`supabase/rollback/`, se aplican en orden inverso):
- `20261217100000_pedidos_whatsapp_rpcs.down.sql`: ABORTA si hay pedidos `channel='whatsapp' AND status='Pending'` (hay que aprobarlos o rechazarlos antes). Hace `DROP` de `store_create_guest_order` y de `store_place_order_internal`, `DROP store_create_order(jsonb,text,text)` + `CREATE` con el texto EXACTO de C1 (`20261208100000:58-235`, GRANT solo authenticated), y restaura `list_pending_web_orders` con el texto de D1.2. Es autoverificable: una sola sobrecarga con 2 argumentos y sin función interna.
- `20261217090000_pedidos_whatsapp_modelo.down.sql`: ABORTA si E1b sigue instalado. Hace `DROP` de las 3 RPCs de config, del índice `uq_customers_guest_phone`, de los CHECK y de `normalize_sv_phone`. Las columnas `channel`, `source` y `store_whatsapp` se DEJAN, porque son inocuas (proposal). Hay una variante comentada que las dropea si se decide.

**Validación en podman** (como D1): Postgres 16 desechable con stubs de `auth`. Se reaplica toda la cadena de migraciones, después E1a y E1b, después las mutaciones de E.4 (cada una tiene que hacer fallar su bloque) y por último un round trip: E1a+E1b → down E1b → down E1a → E1a+E1b otra vez, todo en verde.

## E.11 Testing (Strict TDD)

| Capa | Qué | Cómo |
|------|-----|------|
| SQL | E1a/E1b (E.10) | Primero RED en podman, después GREEN y mutaciones |
| Unit (Edge) | `_shared/guestOrder.test.ts`: parseo y validación, honeypot (sin RPC y `ok:true` sin número), Turnstile (`success:false`, hostname ajeno, action ajena, timeout de siteverify, secreto faltante), CORS (origin permitido, ajeno y ausente; OPTIONS), mapeo de cada SQLSTATE → `{status, code}`, `413`, `405`, logs sin teléfono completo | vitest con `fetch` y `rpc` inyectados |
| Unit (front) | `phoneUtils.normalizeSvPhone` (fixtures de E.3), `whatsappOrderMessage` (formato, sin comillas dobles, encoding de `&`/`#`/emojis/acentos, 30 ítems largos → ≤1800 con `y N productos más` + `PED-`, sin número), `whatsappOrderFlow.classify*` (cada `code`, red, timeout, 5xx, no-JSON), `storeService.createStoreOrder` manda `p_channel` solo si se pasa, `createGuestOrder` (URL, headers, timeout), `getStoreWhatsapp` | vitest |
| Componentes | `CaptchaSlot` (inyecta el script una sola vez, `render` con `action`, `onToken`/`onExpire`/`onError`, sin siteKey sigue siendo NO-OP), `CartPage` (sin número no hay botón), `WhatsAppOrderPanel` (logueado precarga y llama `createStoreOrder(...,'whatsapp')`; invitado valida y llama al servicio; ok → limpia carrito + `location.assign` con número; degradado → `assign` sin número y sin limpiar; negocio → mensaje sin `assign`; botón deshabilitado durante el envío), `SettingsView` (sección solo para admin, guarda y valida), `WebOrdersInbox` (chip + aviso solo para invitado), `OrderListView`/`OrderDetailView` (chip), `CustomerListView` (toggle ON por defecto → `hideGuests`, badge) | vitest + RTL; `window.location.assign` mockeado |
| E2E/QA (E5) | Invitado y logueado en iOS Safari y Android Chrome (abre la app de WhatsApp), abuso (sin token o token reusado → `captcha_failed`; 4.º Pending; honeypot; curl directo a la RPC con anon key → 42501), regresión D1/D2 (aprobar, rechazar, stock, notificación) | Manual + Playwright si aplica |

## E.12 Riesgos, desviaciones y rollback (Batch E)

| Riesgo | Mitigación en el diseño |
|--------|-------------------------|
| El DROP+CREATE de `store_create_order` deja una ventana sin función o con sobrecarga | Es una sola transacción. PostgREST recarga el schema por el event trigger de DDL. La verificación exige exactamente una sobrecarga. El front no cambia el nombre de los argumentos |
| La refactorización altera el comportamiento de C1 | Regresión completa de los casos C1 dentro de E1b + equivalencia contra la RPC de invitado + mutaciones |
| Spam con teléfonos rotativos | Turnstile por pedido + techo por tenant (20/h, 60 abiertos) + RPC solo service_role. Sin reserva de stock: un pedido falso solo cuesta un "Rechazar" |
| El techo bloquea a clientes legítimos durante un ataque | Degradado: igual llegan a WhatsApp sin número (E-D12) |
| Suplantación de teléfono | Nunca se actualiza una fila existente (E-D4) ni se toca una cuenta (E-D5). El aviso de confirmar por WhatsApp en la bandeja |
| Integración GitHub sin desplegar la función | Checklist E5 + `supabase functions deploy` manual |
| Previews sin Turnstile | Documentado (E.7). Se prueba en localhost y prod, o con el alias de preview agregado a mano |
| Un timeout del front con el pedido sí creado | El cliente abre WA sin número y queda un Pending sin referencia. El staff lo ve en la bandeja (mismo nombre y teléfono). Es aceptable |
| `normalize_sv_phone` en índice con `SET search_path` | Se valida en podman. Alternativa documentada en E.3 |

**Desviaciones respecto de la proposal**: (1) E-D12, techo por tenant → degradado y no mensaje; (2) E-D4, los datos distintos de un invitado que vuelve van en `notes`; (3) `customers.source` NULL-able con un solo valor en lugar de un enum completo (E-D2). Ninguna cambia el alcance.

| Pieza | Rollback |
|-------|----------|
| Front | Revert en Vercel, o vaciar el número en el panel: el botón desaparece sin deploy |
| Edge Function | `enabled=false` en `config.toml` + push, o borrarla del dashboard. Los invitados degradan y los logueados no se afectan |
| E1b | `supabase/rollback/20261217100000_pedidos_whatsapp_rpcs.down.sql`: antes resolver los Pending WhatsApp. Restaura C1 y D1.2 exactos |
| E1a | `supabase/rollback/20261217090000_pedidos_whatsapp_modelo.down.sql`: después de E1b. Las columnas quedan |

## E.13 Prerrequisitos manuales (checklist del usuario)

1. Crear una cuenta gratis de Cloudflare → Turnstile → widget "Managed" con los hostnames `planillademosv.vercel.app` y `localhost` (opcional: el alias de preview que se quiera probar).
2. Vercel (Production y Preview): `VITE_TURNSTILE_SITE_KEY=<site key>` y redeploy. Localmente, en `.env.local`, la misma site key.
3. Supabase: `supabase secrets set TURNSTILE_SECRET_KEY=<secret> TURNSTILE_ALLOWED_HOSTNAMES=planillademosv.vercel.app,localhost ALLOWED_ORIGINS=https://planillademosv.vercel.app,http://localhost:5173`. El secreto nunca se pega en un chat ni en el repo.
4. Merge a `main`: se aplican E1a y E1b (autoverificadas). Verificar en Dashboard > Edge Functions que `store-guest-order` aparece con fecha nueva y "Verify JWT" OFF. Si no aparece: `supabase functions deploy store-guest-order --no-verify-jwt`.
5. Entrar como admin → Configuraciones → "WhatsApp de la tienda", cargar el número y probar el link de vista previa.
6. Smoke: un pedido de invitado y uno logueado aparecen en `/pedidos/web` con el chip WhatsApp. Aprobar uno y rechazar el otro.

## E.14 Preguntas abiertas (no bloqueantes)

- [ ] Valores del techo por tenant (20 por hora, 60 abiertos): son los defaults propuestos y se ajustan con una migración.
- [ ] Confirmar la desviación E-D12 (techo → degradado).
