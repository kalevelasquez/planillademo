## Exploration: rediseno-r6b-inicio-db (Inicio: Ventas por vendedor + fix de zona horaria)

Rama de partida: main `e025eeb` (R6a en produccion, sin el panel "Ventas por vendedor"). Solo lectura; nada se edito.

### Current State (hechos con archivo:linea)

**Regla de venta (D2)**: `ORDER_SALE_STATUSES = [Approved, In Preparation, Delivered]` en `src/config/constants.ts:22`. En SQL: `supabase/migrations/20261216090000_dashboard_ventas_solo_confirmadas.sql` (`get_dashboard_metrics` :39-128, `get_sales_trend` :130-194). Es la version vigente de ambas funciones.

**`get_report_sellers`** (version vigente = `20261129090000_blindar_rpcs_definer.sql:308-350`; las de 20260318*/20260319*/20260504* ya fueron reemplazadas):
- Firma `(p_tenant_id uuid, p_start_date timestamptz, p_end_date timestamptz) RETURNS jsonb`, SECURITY DEFINER, `search_path = public, pg_temp`, `assert_internal_user` + `has_permission('reportes','view')` (:322-325). Un vendedor sin `reportes.view` recibe 42501.
- Filtro de estado `o.status NOT IN ('borrador','cancelado','Draft','Cancelled')` (:342) => **incluye Pending** (distinto de D2). La propia migracion D2 lo declara "decision pendiente" (`...confirmadas.sql:21-23`). Lo mismo en `get_report_products` (:386) y `get_report_customers` (:432).
- Filtro de fecha `created_at >= p_start AND <= p_end` inclusivo (:340-341). `LEFT JOIN` desde `user_profiles` => incluye vendedores con $0; `HAVING COUNT(o.id)>0 OR up.role && ARRAY['admin','supervisor','vendedor']` (:345). Devuelve TODOS los vendedores del tenant (no hay scope por usuario). `ORDER BY total_sales DESC`.
- Shape: `{seller_id, seller_name, orders_count, total_sales, avg_ticket}` = `SellerReportItem` (`src/services/reportService.ts:29-35`).
- GRANT/REVOKE en :441-444. Autoverificacion de la 129 lista la firma (`:862`, `:1036`, `:1076`, `:1092`): cualquier cambio de firma romperia ese catalogo historico; cambiar solo el cuerpo con `CREATE OR REPLACE` no.

**Consumidores de `get_report_*` (Reportes)**: `reportService.getSellerReport/getProductReport/getCustomerReport` (`reportService.ts:158-207`) -> `useReportExplorer.tsx:44-50` -> `ReportExplorerView.tsx` (tabs vendedores/productos/clientes + export PDF/Excel). **Reportes arma el rango en UTC** (`useReportExplorer.tsx:40-41`: `${start}T00:00:00Z`..`${end}T23:59:59Z`), no en SV. Si el panel de Inicio usa limites SV (-6h), "Mismo dato que Reportes" solo coincide por periodo si se compara el mismo instante-rango; no habra igualdad exacta con Reportes en las 6 h de borde. Ademas el rango por defecto de Reportes es mes calendario, no ventana rodante.

**Invariante clave para que cuadre con Ventas**: `orders.seller_id` es NULLABLE solo para pedidos web, con CHECK `seller_id IS NOT NULL OR (origin='web' AND status IN ('Pending','Cancelled'))` (`20261208090000_pedidos_web_origen.sql:42,47`). Como Pending/Cancelled NO son venta D2, **todo pedido de venta tiene vendedor** => sum(total vendedores) = total de Ventas del Inicio para la misma ventana (si se usan los mismos limites y el mismo set de vendedores no filtra pedidos). Se debe cubrir con un test de fixtures.

**`get_dashboard_metrics`**: los limites de "hoy/ayer" los pasa el CLIENTE (`p_start_today`... :43-46; filtro `BETWEEN` :69,76). El servidor NO usa `CURRENT_DATE` ni zona => **sin bug de zona en la funcion**. Ya los alimenta `svDayBounds` (`reportService.getTodaySales:98-123`, UTC-6 fijo). Queda solo el codigo muerto `getDashboardStats` (usa medianoche del navegador, `reportService.ts:61-92`).

**`get_sales_trend`** (`...confirmadas.sql:130-194`), `v_timezone TEXT := '-06:00'` (:145):
- :153 `day_series` arranca en `(CURRENT_DATE AT TIME ZONE v_timezone)::date - (p_days-1)`
- :162 bucket de pedido `(created_at AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date`
- :167,173,179 limites de ventana `(CURRENT_DATE AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date - ...`

### Analisis de zona horaria (confirmacion / refutacion)

Evidencia de la documentacion oficial de Postgres (9.9.4, `AT TIME ZONE`): `TIMESTAMP WITH TIME ZONE '2001-02-16 20:38:40-05' AT TIME ZONE '+05'` devuelve `2001-02-16 20:38:40`, es decir **un texto `'+05'` se interpreta como POSIX (signo invertido: `+05` = UTC-5)**. Por simetria `'-06:00'` como TEXTO = POSIX "UTC+6" (el literal ISO `-06` en un timestamp si es UTC-6; el texto de `AT TIME ZONE` no). La forma correcta para un offset fijo seria `INTERVAL '-06:00'` o, mejor, el nombre IANA `'America/El_Salvador'` (sin DST, estable). No tengo Postgres local (sin psql/docker) para ejecutarlo: **la parte POSIX esta confirmada por la doc; el efecto exacto de la cadena de casts hay que verificarlo con el SQL de abajo**.

Razonamiento (sesion `TimeZone=UTC`, el default de Supabase):
1. **Bucket de pedidos (:162)** es CORRECTO por doble inversion accidental: `created_at AT TIME ZONE 'UTC'` -> timestamp con hora UTC; `AT TIME ZONE '-06:00'` (POSIX UTC+6) trata esa hora como si fuera UTC+6 => instante = hora_UTC - 6h; `::date` en sesion UTC => fecha de (UTC-6) = fecha SV. Frágil: depende de que la sesion sea UTC; el comentario "UTC-6" es engañoso.
2. **"Hoy" (:153,:167,:173,:179) es el bug real**: parte de `CURRENT_DATE` (fecha UTC de la sesion). Entre las 18:00 y 23:59 SV, `CURRENT_DATE` ya es el dia siguiente => la serie se corre un dia (ultima etiqueta = manana con 0, y las ventas de "hoy" SV caen en el penultimo punto). Esto SI es seguro por semantica de `CURRENT_DATE` (independiente de la duda POSIX).
3. **Incoherencia interna probable**: `CURRENT_DATE AT TIME ZONE v_tz` (:153) usa una sola conversion, mientras :167/:173/:179 usan dos (`... AT TIME ZONE 'UTC' AT TIME ZONE v_tz`). Si el cast `date -> timestamptz` se resuelve como es habitual (timestamptz es el tipo preferido), la fecha de :153 = `CURRENT_DATE` pero la de :167/:173/:179 = `CURRENT_DATE - 1` => el "hoy" de la serie y el "hoy" de los filtros diferirian un dia: el ultimo dia de la "serie espejo" (`previous`) quedaria en 0 y hay un dia de filtro de mas. Esto NO esta confirmado; el SQL de abajo lo decide (comparar columnas `l153` vs `l167`).
4. Consecuencia para R6a: `useSalesPanel` suma la serie (Σcurrent, Σprevious) y toma conteos y "Hoy" con limites SV => entre 18:00-24:00 SV el total de la serie y los conteos no corresponden a la misma ventana. Riesgo visible, no de datos corruptos.

**SQL de verificacion (solo lectura, pegar en Supabase SQL Editor):**
```sql
SET LOCAL TIME ZONE 'UTC';  -- opcional; el editor ya corre en UTC
SELECT current_setting('TimeZone')                        AS session_tz,
       now()                                              AS now_utc,
       now() AT TIME ZONE '-06:00'                        AS texto_menos6,   -- si POSIX => now_utc + 6h
       now() AT TIME ZONE INTERVAL '-06:00'               AS interval_m6,    -- => now_utc - 6h
       now() AT TIME ZONE 'America/El_Salvador'           AS iana_sv;        -- => now_utc - 6h

-- "hoy" simulado: a las 20:00 SV del 15-dic (= 02:00 UTC del 16-dic) CURRENT_DATE vale 2026-12-16
WITH d(cd) AS (VALUES (DATE '2026-12-16'))
SELECT cd,
       (cd AT TIME ZONE '-06:00')::date                    AS l153_serie,
       (cd AT TIME ZONE 'UTC' AT TIME ZONE '-06:00')::date AS l167_filtros,
       DATE '2026-12-15'                                   AS hoy_sv_correcto
FROM d;

-- bucket de pedidos (esperado SV: 14, 15, 15)
SELECT ts, (ts AT TIME ZONE 'UTC' AT TIME ZONE '-06:00')::date AS bucket_actual,
       (ts AT TIME ZONE 'America/El_Salvador')::date           AS bucket_sv
FROM (VALUES ('2026-12-15 05:30+00'::timestamptz), ('2026-12-15 06:30+00'), ('2026-12-15 23:30+00')) v(ts);
```
Lectura: `texto_menos6 = now_utc + 6h` confirma POSIX. `l153_serie`/`l167_filtros` distintos de `hoy_sv_correcto` confirman el desfase de "hoy" y/o la incoherencia entre :153 y :167. Si `bucket_actual = bucket_sv` los pedidos se agrupan bien (esperado).

**Fix propuesto** (cuerpo de `get_sales_trend`, misma firma/GRANTs): `v_today date := (now() AT TIME ZONE 'America/El_Salvador')::date`; `day_series` desde `v_today-(p_days-1)`; `order_date := (created_at AT TIME ZONE 'America/El_Salvador')::date`; todos los limites con `v_today`. Para el filtro de `created_at` usar un limite `timestamptz` (`((v_today-(2*p_days-1))::timestamp AT TIME ZONE 'America/El_Salvador')`) en vez de comparar timestamptz con date (hoy `created_at >= date` castea la fecha a medianoche de la sesion UTC). Verificar que `pg_timezone_names` tiene `America/El_Salvador` en el proyecto (SELECT en la verificacion; tzdata estandar la incluye).

### Affected Areas
- `supabase/migrations/20261227090000_inicio_vendedores_y_zona.sql` (nuevo) + `supabase/rollback/20261227090000_inicio_vendedores_y_zona.down.sql` (nuevo).
- `src/services/reportService.ts` — agregar `getHomeSellers`; borrar `getDashboardStats` (:57-92, sin consumidores: solo `getTodaySales` y `getSalesTrend` los usa el Inicio, ver `useSalesPanel.ts:49-50`); quitar comentario "LIMITACION CONOCIDA" (:129-132).
- `src/ui/features/reports/DashboardView.tsx` — comentarios R6b (:32-39) y el slot del panel; grid.
- `src/ui/features/reports/home/` — `SellersPanel.tsx`, `useHomeSellers.ts` (+tests), `homeLinks`/gating en `useHomeAccess.ts`.
- `public/locales/{es,en}/common.json` — claves `home.sellers.*` (ingles real, trinquete `[EN]`; `homeI18n.test.ts` las valida).
- Tests que mockean `reportService` (`DashboardView.test.tsx:16`, `DashboardView.refresh.test.tsx:15`, `DashboardView.characterization.test.tsx:37`, `useSalesPanel.test.tsx:5`) — agregar `getHomeSellers: vi.fn()` al mock.
- `reportService.home.test.ts:12` usa `top_products/top_customers` en un mock de `DashboardKPIs`.

### Codigo muerto (punto 3)
- `getDashboardStats` (`reportService.ts:61`): 0 consumidores en `src` (rg), solo se nombra en comentarios de tests de caracterizacion. **Borrar**.
- `DashboardKPIs.top_products/top_customers` (:17-26): el RPC SIGUE devolviendo esas claves y `getTodaySales` castea a `DashboardKPIs` (:121); ningun codigo las lee. Se pueden quitar del tipo (el cast sigue valido porque TS no valida el JSON) y del mock de `reportService.home.test.ts:12`. **No tocar el RPC** (su Top 5 se sigue computando; retirarlo requiere otra migracion de bajo valor). Opcional.

### Approaches

| | A. RPC nuevo `get_home_sellers` (D2) | B. Alinear `get_report_sellers` a D2 y reusarlo | C. A + alinear los 3 `get_report_*` a D2 |
|---|---|---|---|
| Que hace | Funcion nueva, D2, scope por rol, gate = el de Ventas | Cambia el filtro de estado de la existente | A mas migrar tambien products/customers |
| Impacto en Reportes | Ninguno (Reportes sigue incluyendo Pending) | Cambia las cifras historicas de la tab Vendedores (deja de contar Pending) | Cambia las 3 tabs coherentemente |
| "Mismo dato que Reportes" | Falso mientras Reportes cuente Pending => cambiar el copy o hacer C | Verdadero para Vendedores | Verdadero y consistente |
| Vendedor ve solo lo suyo | Si, en el RPC nuevo (admin/supervisor = todos) | No: la funcion exige `reportes.view` y devuelve todos; no sirve para vendedores sin cambiar contrato | Idem A para Inicio |
| Riesgo prod | Bajo (aditivo, rollback = DROP) | Medio (cambia numeros que el cliente ya exporta) | Medio-alto (3 funciones, mas fixtures) |
| Esfuerzo | Bajo-Medio | Bajo, pero el gate sigue bloqueando a vendedores | Medio |

### Recommendation

**Approach A en R6b** (migracion aditiva): `get_home_sellers(p_tenant_id uuid, p_start_date timestamptz, p_end_date timestamptz) RETURNS jsonb` con el mismo shape que `SellerReportItem`, SECURITY DEFINER + `assert_internal_user` (sin `has_permission('reportes')`: el gate es el de Ventas, `pedidos.can_view`), regla D2, mismo set/orden/HAVING de vendedores que `get_report_sellers`, y scope: `('admin' o 'supervisor' = ANY(get_auth_roles()))` => todos; si no, solo `up.id = auth.uid()` (mismo patron que `get_dashboard_metrics`/`get_sales_trend`). Incluye 0 pedidos/$0. En la MISMA migracion: fix de `get_sales_trend` (cuerpo, misma firma). `get_dashboard_metrics` NO se toca. Reportes queda intacto; la decision de alinear `get_report_*` a D2 (approach C) se deja como pregunta al usuario y, si dice SI, entra como migracion aparte o mismo archivo con fixtures (recomiendo aparte: R6b queda chico y reversible). El copy del panel: usar "Mismo criterio que Ventas" (verdadero) mientras Reportes no se alinee; si se alinea, "Mismo dato que Reportes" del PDF.

**Estructura de la migracion** (patron D2): `BEGIN; lock_timeout 3s; >>> IMPLEMENTACION; Seccion A (catalogo: firmas, SECURITY DEFINER, search_path, has_table_privilege-skip, filtro D2 y 'America/El_Salvador' en `prosrc`); Seccion B (fixtures en el sentinel ZZ001: pedidos Approved/InPrep/Delivered cuentan, Pending/Cancelled/Draft no; vendedor con $0 aparece; vendedor ve solo su fila; admin ve todos; suma de vendedores = suma de `get_sales_trend` current para el mismo rango; pedido a las 23:30 SV y a las 00:30 SV cae en el dia correcto; "hoy" correcto simulando hora via fixture con `created_at` controlado). Rollback: `.down.sql` = DROP FUNCTION get_home_sellers + restaurar cuerpo previo de `get_sales_trend` (copia de `...confirmadas.sql:130-194`) como migracion hacia adelante (convencion del repo, ver rollback de 20261216).`

**Orden de migraciones (timestamp)**: local main llega a `20261224090000`. Sin pushear: R3b `20261225090000_despacho_rpcs.sql` (`../planilla-r3b`) y whatsapp `20261226090000_whatsapp_core.sql` (`../planilla-whatsapp`). Ninguna toca `get_report_*`, `get_sales_trend` ni `get_dashboard_metrics` (rg) => R6b es independiente. Propuesta: **`20261227090000_inicio_vendedores_y_zona.sql`** (el mas alto). Regla de Supabase CLI: `db push` rechaza migraciones locales con timestamp MENOR al ultimo aplicado en remoto ("Found local migration files to be inserted before the last migration on remote database") salvo `--include-all`. Por tanto: si R6b (27) se aplica antes que R3b (25) / bot (26), esas dos quedan bloqueadas hasta usar `--include-all` o renombrarlas (a 28/29...). Opciones: (1) **orden de merge = timestamp**: pushear R3b -> bot -> R6b (ideal, nada que renombrar; R6b espera); (2) R6b va primero y se renombra R3b/bot a timestamps posteriores a 27 (renombrar un archivo NO aplicado es seguro; solo se actualiza el nombre del `.down.sql` y las referencias "Rollback:" del encabezado); (3) dejar los timestamps y empujar con `--include-all` (funciona porque son independientes, pero es un flag que hay que recordar y el pipeline de auto-aplicado quiza no lo usa: no encontre workflows en `.github`, asi que desconozco el mecanismo exacto de despliegue). Recomiendo (1) si R3b entra pronto, de lo contrario (2) para R3b/bot, ya que R6b es el cambio de menor riesgo y el usuario ve valor inmediato. Nunca renombrar una migracion ya aplicada.

### Frontend (R6b)
- `reportService.getHomeSellers(tenantId, now, days)` -> `supabase.rpc('get_home_sellers', {p_tenant_id, p_start_date, p_end_date})` con `periodWindow(now, days).current` (inicio = medianoche SV de `days-1` dias atras, fin = fin del dia SV de hoy; el mismo helper que ya usan los conteos) y tipo `SellerReportItem`.
- `useHomeSellers({tenantId, days, now, enabled, tick})` sobre `useHomeQuery` (seq guard, datos previos mientras refetch), con `days` en `data` como `useSalesPanel` (no mostrar valores de otro periodo) y el mismo periodo del selector de `SalesPanel` (el estado `days` ya vive en `DashboardView.tsx:51`).
- `SellersPanel.tsx` dentro de `HomeBlock`: fila = `Avatar` (iniciales), nombre, "N pedidos", monto (`formatMoney`), barra proporcional (`max` = 100%, `$0` => barra vacia; `max=0` => todas vacias sin dividir por cero). Vendedor: una sola fila (la suya). Estado vacio ("Sin vendedores"), error + reintentar por bloque. Subtitulo "Mismo criterio que Ventas" (o "Mismo dato que Reportes" si se alinea, ver Q1).
- Gate: `access.orders` (= `pedidos.can_view`, igual que Ventas y Ultimos pedidos). **No** exigir `reportes.view` (el RPC nuevo no lo pide; asi el vendedor ve lo suyo). Si el usuario no es vendedor/admin/supervisor el RPC devuelve `[]` => no montar el panel (o `HomeEmpty` del bloque).
- Layout (`DashboardView.tsx:84-94`, hoy grid de 3 col: Ventas `col-span-2` + Vender primero `col-span-1`, Ultimos pedidos `col-span-3`): pasar Ultimos pedidos a `lg:col-span-2` y poner `SellersPanel` `lg:col-span-1` en la segunda fila (como el PDF: Ultimos pedidos izquierda, Ventas por vendedor derecha). Si no hay `inventory` o no hay `orders`, los `col-span` condicionales ya existentes se mantienen; cuando falta `access.orders` el panel no se monta. Mobile: una columna, orden DOM atencion, Ventas, Vender primero, Ultimos pedidos, Vendedores. Actualizar el comentario de las :32-39 y quitar la NOTA R6b.
- `lastRefresh` (:60-65): incluir `sellers.updatedAt` en el `latest(...)`.
- Quitar la "LIMITACION CONOCIDA" de `reportService.getSalesTrend` y de `DashboardView` cuando el fix este en main (o dejarla hasta confirmar en prod).

### Risks
- **Prod**: push a main autoaplica migraciones; un error en el cuerpo nuevo de `get_sales_trend` rompe el grafico de TODOS los tenants => autoverificacion con fixtures + `has_table_privilege` skip + rollback probado.
- **Orden de timestamps** (ver arriba): R6b puede bloquear R3b/bot si se aplica primero.
- **Cambio visible de numeros**: el fix de zona cambia el grafico entre 18:00-24:00 SV (lo esperado). Aprobar alinear `get_report_*` cambia cifras historicas de Reportes (Pending sale de totales) — el cliente podria haber exportado reportes con la regla vieja.
- **Reportes usa rango UTC**, Inicio SV: igualdad exacta con Reportes solo si se corrige `useReportExplorer.tsx:40-41` a limites SV (cambio de Reportes, fuera de alcance salvo que el usuario lo pida).
- **Vendedores desactivados**: la definicion vigente ya no filtra `is_active` (la original de 20260318225000:38 si); un vendedor dado de baja con $0 aparece. Decidir si el nuevo RPC filtra `is_active`/borrado (consistencia con Reportes vs limpieza).
- **Seguridad**: RPC DEFINER nuevo = superficie; seguir el patron `assert_internal_user` + scope por `get_auth_roles()`, REVOKE PUBLIC/anon, GRANT authenticated. Test de aislamiento entre tenants y de vendedor-solo-self (la autoverificacion de 129 ya tiene el patron de claims).
- **Tests**: todos los mocks de `reportService` en tests del Inicio necesitan `getHomeSellers`; olvidarlo rompe `DashboardView*.test`.
- **Sin acceso a BD local**: el comportamiento de `AT TIME ZONE '-06:00'` y de los casts de `CURRENT_DATE` no se pudo ejecutar; la fase design/apply debe correr el SQL de verificacion antes de afirmar el efecto exacto en :167-179.

### Preguntas para el usuario
1. **"Mismo dato que Reportes"**: ¿Alineamos tambien `get_report_sellers/products/customers` a la regla D2 (Reportes deja de contar Pending, cambian cifras historicas)? Recomiendo NO en R6b (migracion aparte despues) y rotular el panel "Mismo criterio que Ventas"; asi R6b es aditivo y reversible.
2. **Quien ve el panel**: ¿Gate = `pedidos.can_view` (como Ventas), admin/supervisor ven todos los vendedores y los demas solo su fila? Recomiendo SI (no exigir `reportes.view`).
3. **Orden de migraciones**: ¿R6b va DESPUES de R3b y del bot (empujar 25 -> 26 -> 27, recomendado si R3b sale pronto) o va primero y renombramos R3b/bot a 28/29? Recomiendo R6b = `20261227090000` y empujar en orden de timestamp.
4. **Vendedores inactivos**: ¿el panel oculta usuarios `is_active=false` con $0 (recomendado) o replica exacto a Reportes? (Si tienen ventas en el periodo siempre aparecen.)
5. **Verificacion previa**: ¿puedes correr en el SQL Editor el bloque de "SQL de verificacion" y pegar el resultado? Recomiendo SI antes de `sdd-design` (no tengo Postgres local para confirmar el efecto exacto de :153 vs :167).

### Ready for Proposal
Si. Con Q1 (NO alinear Reportes ahora) y Q2 = SI el alcance queda cerrado: 1 migracion (RPC nuevo + fix `get_sales_trend`) + panel frontend + limpieza de codigo muerto. Q3-Q5 tienen recomendacion por defecto.
