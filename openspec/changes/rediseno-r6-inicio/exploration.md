## Exploration: rediseno-r6-inicio (Inicio / dashboard)

Fuente: PDF "Rediseño del sistema - PedidosWA.pdf" pagina 2 ("01/10", Inicio). Es la UNICA pagina de Inicio (el PDF solo tiene 10 pantallas; p.11 es Empleados). El PDF no muestra mobile, estados vacios, loading ni errores.
Rama: R4a esta SIN commitear en `feat/rediseno-r4-productos-clientes`; R1/R2/R3a en produccion.

### Current State

**Ruta**: `ROUTES.ADMIN_HOME = '/inicio'` (`src/config/storePaths.ts`); `AdminApp.tsx:266` -> `<DashboardView />` (lazy). Es el `start_url` de la PWA y el destino de login / `*` / ProtectedRoute. Nav: `navSections.ts` item `inicio` con `gate: true` (TODO usuario interno lo ve, sin permiso) y `mobilePrimary`. El shell R1 ya trae breadcrumb "Teknergy / Inicio", campana (`NotificationBell`, realtime) y avatar (`UserMenu`) -> el header de chrome del PDF YA existe; solo falta el bloque de saludo.

**`src/ui/features/reports/DashboardView.tsx`** (273 lineas) + `components/SalesTrendChart.tsx` (233). CERO tests, CERO i18n (todo espanol hardcodeado: "Panel de Rendimiento", "Top 5 Productos (Hoy)"...), colores viejos (`#02B446` hardcodeado en el chart, KPICard con `bg-white`/`shadow-sm`, iconos lucide en cajas de color). Contenido actual:
- Header "Panel de Rendimiento" + "Actualizado: hora" + boton Refrescar (carga manual, sin auto-refresh).
- 3 KPIs: Ventas del Dia (con `TrendIndicator`, muestra **"N/D"** sin previo y fabrica "+100%" si ayer=0 y hoy>0), Pedidos del Dia, Pedidos Pendientes (= Approved + In Preparation, mal rotulado "pendientes").
- `SalesTrendChart` (recharts AreaChart, lazy `import('recharts')`): periodos 7/30/90 ("Semana/Mes/90 dias"), serie actual vs "periodo espejo" (punteado), tooltip propio, leyenda, "Valores en USD", estado vacio.
- Top 5 Productos (hoy) y Top 5 Clientes (hoy).

**Servicios/RPC** (`src/services/reportService.ts`, ultimo cuerpo vigente: `supabase/migrations/20261216090000_dashboard_ventas_solo_confirmadas.sql`, D2):
- `get_dashboard_metrics(tenant,user,roles,start/end today,start/end yesterday)` -> `{today:{total_sales,orders_count,pending_orders}, comparison:{previous_*, *_trend}, top_products, top_customers}`. SECURITY DEFINER, `assert_internal_user`, admin/supervisor ven todo; los demas solo `seller_id = auth.uid()`. **Venta = Approved | In Preparation | Delivered** (Pending/Cancelled/Draft NO cuentan). `pending_orders` = Approved+In Prep (snapshot, no por fecha).
- `get_sales_trend(tenant,user,roles,p_days)` -> array `{fullDate,label,current,previous}` por dia, ventana **rodante** de N dias vs la ventana espejo anterior, misma regla de venta, bucket por dia en UTC-6 (`v_timezone '-06:00'`).
- `get_report_sellers/products/customers(tenant,start,end)`: exigen permiso `reportes.view`; AUN usan `NOT IN ('borrador','cancelado','Draft','Cancelled')` (INCLUYEN Pending): la propia migracion D2 los deja como "decision pendiente". Es la fuente de "Ventas por vendedor — Mismo dato que Reportes".
- `getDashboardStats` calcula "hoy/ayer" con `new Date(y,m,d)` del NAVEGADOR (zona local del equipo), mientras el trend usa -06:00 de servidor: inconsistencia de zona.

**Datos que ya existen sin RPC** (PostgREST, RLS por rol: `orders_access_v5` -> vendedor solo ve sus pedidos; admin/supervisor todos; `products_access_v5` por tenant):
- `orderService.countByStatus(tenantId, status)` (head count) — ya lo usan `navBadgesStore` (Pending -> badge Pedidos; Approved+InPrep -> badge Despacho) y `countTabCounts`.
- `orderService.getOrders(tenantId, page, q, filters, limit)` con `ORDER_LIST_SELECT` (order_number, created_at, status, origin, total_amount, `customers(business_name)`, `creator:user_profiles(full_name)`), orden `created_at desc`.
- `productService.getProducts(... options.sort 'mas-dias' | 'menos-stock')` y `getInventorySummary()` (pagina de 1000 en 1000). `Product.image_url` (+ `ProductImage` con placeholder), `entry_date`, `available_quantity`.

**Roles**: `ROLES` admin, supervisor, vendedor, despachador, preparador_planilla, aprobador_planilla. Permisos por `canView('pedidos'|'despacho'|'inventario'|'clientes'|'reportes')` (MainLayout ya carga `perms`; `usePermission(resource)` existe).

**Realtime/polling**: no hay infraestructura de polling. `NotificationBell` ya escucha `orders` (aprobaciones) y `DispatcherDashboard` un canal `dispatch-updates` + `useNavBadgesStore.refetch()`. `navBadgesStore.refresh` corre en cada cambio de ruta.

**Tests relacionados**: `DashboardView`/`SalesTrendChart`/`reportService` NO tienen tests. Solo `pwaConfig.test.ts` lista la ruta `.../features/reports/DashboardView.tsx` en `isAdminModule` (si se mueve el archivo, revisar `pwa.config`), `SidebarNav/navSections/NotificationBell` usan `/inicio`. `AdminApp.test.tsx` menciona la vista. Cobertura de caracterizacion: a crear.

### Primitivas reutilizables (R1-R4a)

| Primitiva | Estado | Uso en Inicio |
|---|---|---|
| `PageHeader` (eyebrow/title/description/actions, icon opcional) | commiteada | El PDF NO usa PageHeader: usa saludo propio ("Lunes 14 de diciembre de 2026" + "Buenos dias, Claudia" serif grande + "Actualizado a la 1:16 p. m. . se actualiza solo" a la derecha). Se puede reusar el estilo (display) pero no el componente tal cual |
| `StatCard` (label/value/hint/tone neutral\|alert) | **SOLO R4a, sin commitear** | Sirve para los 4 KPIs de Ventas (Hoy / Esta semana / Semana anterior / Pedidos esta semana); necesita variante/slot para el delta ("-100% vs. semana anterior", rojo) |
| `FilterChips` | **SOLO R4a, sin commitear** | No aplica (el PDF usa un segmentado Semana/Mes/90 dias -> usar `Tabs`/segmentado propio o un `SegmentedControl` pequeno) |
| `Badge` / `StatusBadge` + `orderStatusTone` | commiteadas | "Pendiente/Aprobado/En preparacion" de Ultimos pedidos (ya coincide con el PDF: pastillas con color por estado) |
| `Avatar` | commiteada | Iniciales de vendedores (AV/CG/TE) |
| `ProductImage` (placeholder) | commiteada | Miniaturas de "Vender primero" |
| `Card`, `Skeleton`, `Banner`, `SidePanel`, `RowActionsMenu`, `Pagination` | commiteadas | Card/Skeleton si; SidePanel/RowActionsMenu/Pagination NO aplican en Inicio |
| `Tabs` | commiteada | Solo si se prefiere para el selector de periodo |
| `useMediaQuery` | commiteada | Layout mobile (grid 12 col -> 1 col) |
| `navBadgesStore` (`pendingOrders`, `toDispatch`) | commiteado | Dos de las tres tarjetas de atencion: Pending = 1 (coincide con el badge "1" de Pedidos en el PDF). OJO: `toDispatch` = Approved+InPrep = 11 en el PDF, pero la tarjeta "Por preparar" muestra **9** = solo **Approved** ("Aprobados, esperando bodega") -> hace falta `countByStatus(Approved)` suelto (ya existe el metodo) |
| `inventorySummary` (`daysInStorage`, `computeInventorySummary`), `stockUtils.isLowStock`, `LOW_STOCK_THRESHOLD=40`, `AGED_LOT_DAYS=24` | **R4a, sin commitear** (constants.ts tiene diff local) | `daysInStorage` para "26 dias"; `AGED_LOT_DAYS=24` coincide EXACTO con los 24-26 dias del PDF; umbral stock bajo = `<40` igual que "Menos de 40 cajas" |
| `orderStatusTone` + tokens `--color-status-*` en `src/ui/styles/index.css` | commiteado | Colores de chips/tarjetas; verde brand (`--color-primary #0d3a2d` en panel) |
| Chart | `recharts ^3.8` ya en deps, import lazy | Restyle: linea solida vs punteada, sin relleno de area, ejes $0..$240, 7 ticks, "Hoy" como ultimo label |

**Recomendacion de rama**: R6 necesita `StatCard` (y conviene `stockUtils`/`inventorySummary`/`AGED_LOT_DAYS`) que solo viven en el working tree de R4a. Orden recomendado (igual que R2/R3: "archivar y sincronizar" antes de seguir): (1) cerrar y commitear R4a en `feat/rediseno-r4-productos-clientes`, mergear a main; (2) crear `feat/rediseno-r6-inicio` DESDE main actualizado. Si el usuario no quiere esperar el merge, la alternativa es ramificar desde la rama de R4a (apilado; R6 queda bloqueado hasta que R4a entre y se rebasa). NO ramificar con cambios sin commitear: el working tree de R4a esta tocando `constants.ts`, `productService.ts` y locales que R6 tambien tocara (locales = conflictos garantizados).

### PDF: Inicio (pagina 2, "01/10") — descripcion completa

Layout desktop (shell R1: sidebar verde con Inicio activo, secciones OPERACION [Pedidos badge 1, Despacho badge 11, Productos, Clientes], PLANILLA, ADMINISTRACION, "Tienda en linea"). Contenido:

1. **Cabecera**: linea chica "Lunes 14 de diciembre de 2026"; H1 serif "Buenos dias, Claudia" (saludo segun hora + nombre de pila del perfil); a la derecha, reloj + "Actualizado a la 1:16 p. m. . se actualiza solo" (auto-refresh; ya no hay boton Refrescar).
2. **REQUIERE ATENCION** (eyebrow) — 3 tarjetas clicables con chevron:
   - Verde: **1** "Pedido por aprobar" / "Llego de la tienda hace 7 dias" (antiguedad del pedido Pending mas viejo + origen) -> Pedidos tab Por aprobar.
   - Neutra: **9** "Por preparar" / "Aprobados, esperando bodega" -> Despacho.
   - Roja/ambar: **2** "Productos con stock bajo" / "Sandia rayada y Fresa" (nombres de los de menor stock) -> Productos filtrado por stock bajo.
3. **Ventas** (card grande, izquierda): titulo "Ventas" + segmentado **Semana | Mes | 90 dias**. 4 metricas: **Hoy** $0.00 "0 pedidos"; **Esta semana** $0.00 "-100% vs. semana anterior" (rojo); **Semana anterior** $425.25 "4 pedidos"; **Pedidos esta semana** 0 "4 la semana anterior". Grafico de lineas: ventana de 7 dias (8 dic ... Hoy) con eje Y en $ (0-240), serie "Esta semana" (solida, verde oscuro) y "Semana anterior" (punteada, alineada por dia), leyenda abajo e "Valores en USD". Inferencia: "semana" = ventana RODANTE de 7 dias (no semana calendario: el lunes 14 la ventana arranca el 8), exactamente la semantica de `get_sales_trend`. Se confirma con "-100%" = (0-425.25)/425.25.
4. **Vender primero** (card derecha): "Lotes con mas dias en bodega"; 4 filas con FOTO, nombre ("Pera Bartlett"), "130 cajas en stock", chip rojo-ambar "26 dias"; link "Ver inventario completo" (-> Productos). = productos con stock > 0 ordenados por `entry_date asc` (los 4 mas antiguos), mismo concepto que el KPI "24 dias o mas" de R4a.
5. **Ultimos pedidos** (card izquierda inferior): "Ver todos" (-> Pedidos); 5 filas: cliente en negrita, `PED-20261207-0026 . 7 dic` (mono + fecha corta), `StatusBadge` (Pendiente/Aprobado/En preparacion), total en serif ($152.00).
6. **Ventas por vendedor** (card derecha inferior): "Mismo dato que Reportes"; avatar con iniciales, nombre, "4 pedidos", monto a la derecha y barra de progreso proporcional (max = 100%); vendedores sin ventas igual aparecen ($0.00, 0 pedidos, barra vacia).

Bullets del PDF (intencion): (a) lo pendiente arriba con acceso directo; (b) ventas comparadas con la semana anterior, **sin "N/D"**; (c) lotes que conviene vender primero, con foto y dias en bodega; (d) ultimos pedidos y ventas por vendedor en la misma vista.
No se ve en el PDF: loading, error, vacio ("todo al dia" cuando atencion = 0), mobile, variantes por rol, tooltip del grafico, que pasa cuando el periodo es Mes/90 dias (rotulos de los KPIs), ni zona horaria.

### Gap analysis (PDF vs hoy)

| Elemento PDF | Hoy | Fuente de dato | Nuevo? / costo |
|---|---|---|---|
| Fecha + saludo + nombre | no | `authStore.profile.full_name`, `Intl` es-SV | Frontend. Saludo por hora local; fecha formateada i18n (es/en) |
| "Actualizado a la ... se actualiza solo" | "Actualizado: hora" + boton Refrescar | — | Frontend: polling ~60 s + `visibilitychange` + reuso del refetch de navBadges; o realtime sobre `orders` (hay patron en `NotificationBell`/dispatch). Quitar boton |
| Atencion 1: Pedido por aprobar + "hace N dias" | no (badge sidebar da solo conteo) | `countByStatus(Pending)` + 1 query `orders` Pending `order by created_at asc limit 1` (created_at, origin) | Frontend, 2 queries baratas (head + limit 1). RLS filtra por rol |
| Atencion 2: Por preparar = Approved | no (existe `toDispatch`=Approved+InPrep) | `countByStatus(Approved)` | Frontend, 1 head count. Aclarar copy ("9" vs badge "11") |
| Atencion 3: Stock bajo + 2 nombres | no | `products` head count `.in(status,[active,incomplete]).lt(available_quantity,40)` + `limit 2 order available_quantity asc` | Frontend, 2 queries baratas; NO hace falta `getInventorySummary` (full scan). Regla = misma que R4a (`isLowStock`, status active+incomplete) |
| KPI Hoy ($, pedidos) | SI (`get_dashboard_metrics.today`) | RPC existente | Reuso. Regla venta = D2 |
| KPI Esta semana $ y Semana anterior $ | no (solo hoy vs ayer) | Suma de `get_sales_trend(7)` (`current`/`previous` ya vienen por dia) | Frontend: sumar el array, 0 RPC nuevo |
| Delta "-100% vs semana anterior" (sin N/D) | `TrendIndicator` con N/D y +100% inventado | calculo cliente sobre las 2 sumas | Frontend; definir texto cuando previo=0 (decision) |
| Pedidos esta semana / semana anterior (conteos) | no (trend solo devuelve $) | 2 head counts `orders` status in (A,IP,D) + rango de fechas | Frontend con limites UTC-6 explicitos (sin DST en El Salvador); o RPC nuevo. Conteo = barato |
| Selector Semana/Mes/90 dias | SI (7/30/90) | `get_sales_trend(p_days)` | Reuso. KPIs deben seguir el periodo (rotulos "Este mes"? definir) y los head counts se parametrizan por N |
| Grafico 2 lineas, ejes $ | AreaChart verde viejo | `get_sales_trend` | Frontend: restyle recharts (LineChart, tokens PDF, sin gradiente) |
| Vender primero (4 lotes, foto, dias) | no | `products` `status=active, available_quantity>0, order entry_date asc limit 4` (+ `daysInStorage`, `ProductImage`) | Frontend, 1 query con limit; sin tope 1000. Decidir si respeta "recorte por ultima importacion" (`getProducts` lo hace con `excludeHistorical`) |
| Ultimos pedidos (5) | no (Top 5 productos/clientes de HOY) | `orderService.getOrders(tenant,1,'',{},5)` | Frontend; definir que estados entran (Draft/Cancelled) |
| Ventas por vendedor (+barra, incluye $0) | no | `get_report_sellers(start,end)` (requiere `reportes.view`) | RPC existe, pero (1) incluye Pending, distinto de la regla D2 de los KPIs; (2) solo roles con reportes; (3) incluye vendedores sin ventas (ok, como el PDF). Para "mismo dato que Reportes" = alinear regla (migracion) |
| Top 5 productos / clientes de hoy | SI | RPC | NO estan en el PDF -> se retiran de Inicio (siguen en Reportes). Confirmar |
| Mobile | grid colapsa | — | Sin guia del PDF: propuesta propia (atencion en carrusel/stack, ventas full-width, listas apiladas) |
| Estados vacios / error | parcial | — | Definir: atencion 0 -> "Todo al dia"; error por bloque con reintento (bloques independientes) |
| Variantes por rol | RPC ya scopea vendedor; UI no | permisos + roles | Definir (pregunta 5) |
| i18n | 0 claves | `public/locales/{es,en}` | Namespace nuevo `dashboard`/`home` con ingles REAL (trinquete `[EN]`) |

### Zona horaria (El Salvador, UTC-6 sin DST)

- `get_sales_trend` agrupa por dia en -06:00 pero deriva "hoy" de `CURRENT_DATE` (fecha de sesion = UTC en Supabase): **a verificar** — entre las 18:00 y 24:00 hora SV, `CURRENT_DATE` ya es "manana" en UTC, asi que la ultima etiqueta del grafico podria ser el dia siguiente y la ventana se correria 1 dia. No lo he reproducido (leer no basta, hay que correr la funcion con `now()` simulado); si se confirma, es un bug de produccion que R6 expone mas (el PDF muestra "Hoy" como ultimo punto).
- `getDashboardStats` usa medianoche del NAVEGADOR: si el equipo no esta en UTC-6, "Hoy" difiere del trend. R6 deberia unificar en un helper puro `svDayBounds(now, daysAgo)` (offset fijo -06:00, `now` inyectado, testable) y/o mover el calculo al servidor.
- "Hace 7 dias" (Pending mas viejo) y "Ingreso el 18 nov" no son sensibles (diferencia de dias; `daysInStorage` ya usa fecha local).

### Approaches

1. **A — Frontend-only (cero migracion)**: reusar `get_dashboard_metrics` (hoy), `get_sales_trend(N)` (serie + sumas), head counts PostgREST (atencion, pedidos por ventana), `getOrders(limit 5)`, query `products` con limit (vender primero, stock bajo), `get_report_sellers` (vendedores, solo con `reportes.view`).
   - Pros: sin riesgo de produccion (push a main aplica migraciones a PROD), rapido, todo testeable con mocks de servicios; reutiliza RLS para scope por rol.
   - Cons: ~10-12 llamadas en paralelo al cargar (cada bloque independiente: manejable con hooks por bloque + Skeleton); conteos por ventana dependen de limites de fecha calculados en cliente (helper UTC-6); vendedores usa regla distinta (incluye Pending) => posible discrepancia visible "Ventas $X" vs suma de vendedores; no arregla el posible bug de `CURRENT_DATE`.
   - Esfuerzo: Medio.
2. **B — Un RPC de lectura nuevo `get_dashboard_home(...)`**: devuelve en una llamada atencion, KPIs por periodo (ventas+pedidos actual/previo/hoy), vendedores (regla D2), y corrige la zona. Migracion autoverificable (patron D2) + rollback + tests SQL.
   - Pros: una sola ida y vuelta, reglas de negocio en un solo lugar (consistencia garantizada KPI vs vendedores), zona horaria server-side, sin limite de 1000 filas.
   - Cons: migracion a PRODUCCION (autoaplica en push), SECURITY DEFINER + scope por rol a mano (superficie de seguridad, hardening `assert_internal_user`/`has_permission`), mas lento de iterar en diseno, acopla UI a un JSON grande; Vender primero / Ultimos pedidos seguirian siendo PostgREST (necesitan foto/cliente).
   - Esfuerzo: Alto.
3. **C — Mixto por fases (recomendado)**: R6a = Approach A SIN panel de vendedores (todo lo demas del PDF); R6b = migracion chica y aditiva: alinear `get_report_sellers` (y/o un RPC `get_sales_by_seller(start,end)` para Inicio con la regla D2, visible a quien tenga `reportes.view`) + fix `CURRENT_DATE`/zona si se confirma + panel de vendedores.
   - Pros: R6a entra a produccion sin tocar BD (mismo perfil de riesgo que R2/R3a); la unica decision de negocio abierta (que cuenta como venta en Reportes) queda aislada en R6b; el usuario ve el 90% del rediseno ya.
   - Cons: Inicio queda temporalmente sin el panel de vendedores (o con el hueco); dos PRs.
   - Esfuerzo: Medio + Bajo-Medio.

### Recommendation

**Approach C (R6a frontend-only + R6b migracion chica de vendedores/zona)**, ramificando desde main DESPUES de mergear R4a.

R6a (estimado ~25-30 archivos, mismo estilo R4a: contenedor delgado + bloques presentacionales + hooks de datos por bloque + helpers puros con `now` inyectado):
- `DashboardView` reescrita como contenedor; bloques: `HomeGreeting`, `AttentionCards`, `SalesPanel` (selector de periodo + 4 `StatCard`/metricas + `SalesChart` recharts restyle), `SellFirstList`, `RecentOrders`.
- Servicios nuevos (solo lectura, sin tocar existentes salvo agregar metodos): `orderService.getOldestPending`, `orderService.countSalesOrders(tenant,from,to)`, `productService.getLowStockSummary`, `productService.getOldestStockLots(limit)`.
- Helpers puros + tests: `svDayBounds`, `periodSummary(series)` (sumas + delta sin N/D), `relativeDays`, `greeting(hour)`.
- i18n namespace nuevo (es + en real), tests de caracterizacion/bloques con servicios mockeados, `AdminApp.test` intacto.
- Mantener `src/ui/features/reports/DashboardView.tsx` (path usado por `pwaConfig.test`/`isAdminModule`).

R6b: migracion autoverificable (patron D2: catalogo + fixtures + sentinel) con rollback; panel `SellersSales`; decision sobre alinear `get_report_*` con la regla D2.

### Risks

- **Dependencia de rama/commit**: `StatCard`, `stockUtils`, `inventorySummary`, `AGED_LOT_DAYS` estan sin commitear en la rama de R4a; ramificar antes de mergearla = conflictos en `constants.ts`, `productService.ts` y `public/locales/*/common.json`.
- **Consistencia de cifras**: KPIs usan regla D2 (solo Approved/InPrep/Delivered) pero Reportes/vendedores incluyen Pending. Sin R6b, "Ventas por vendedor" no suma lo mismo que "Ventas" (el PDF promete "mismo dato que Reportes").
- **Zona horaria**: posible desfase 18:00-24:00 SV en `get_sales_trend` (CURRENT_DATE UTC) y "hoy" del navegador en `getDashboardStats`. Los head counts de la ventana semanal deben usar limites -06:00 explicitos o no cuadraran con las sumas del RPC.
- **Semantica "semana"**: PDF = ventana rodante de 7 dias; si el cliente espera semana calendario (lun-dom) hay que cambiar el RPC. Confirmar.
- **Carga**: ~10-12 queries al montar + polling cada ~60 s por usuario conectado; usar head counts (sin filas), `limit`, backoff si `document.hidden`. Los vendedores no deben disparar `get_report_sellers` (sin permiso -> 42501).
- **Scope por rol**: RLS de `orders` limita al vendedor a SUS pedidos (tarjetas y listas quedan "mias"); un despachador sin `pedidos`/`inventario` veria bloques vacios o sin permiso. Sin definir, riesgo de filtrar datos o de mostrar ceros engañosos.
- **Stock bajo del PDF = 2 "Sandia rayada y Fresa"**: la regla R4a incluye lotes con stock 0 e `incomplete`; el cliente puede esperar excluir agotados. Confirmar.
- **Dias en bodega**: `entry_date` NULL -> sin chip (guion); "Vender primero" debe excluir stock 0 y `unavailable`.
- **Trinquete i18n**: toda clave nueva necesita ingles real; `dashboard` hoy no tiene namespace.
- **Recharts**: tests en jsdom con ResponsiveContainer suelen necesitar mock; mantener import lazy (chunk admin).
- **Sin tests previos**: cambio de comportamiento sin red de seguridad -> escribir caracterizacion del contrato RPC (shape `DashboardKPIs`/`SalesTrendPoint`) antes de reescribir.

### Preguntas de decision para el usuario

1. **Division y orden**: ¿R6a frontend-only (todo menos "Ventas por vendedor") y R6b aparte con migracion? Recomiendo SI: R6a entra a produccion sin tocar BD; R6b solo si confirmas la regla de negocio de la pregunta 3.
2. **Rama base**: ¿cerramos y mergeamos R4a primero y R6 sale de main? Recomiendo SI (evita conflictos con `constants.ts`, `productService.ts` y locales; StatCard queda en main).
3. **Regla de "venta" en Reportes**: los KPIs de Inicio ya cuentan solo Approved/In Preparation/Delivered (D2), pero `get_report_sellers/products/customers` incluyen Pending. Para que "Ventas por vendedor" sea "el mismo dato que Reportes" y cuadre con los KPIs, ¿alineamos Reportes a la regla D2 (migracion en R6b)? Recomiendo SI, con rollback; alternativa: panel de vendedores con su propio RPC D2 y dejar Reportes igual (hay discrepancia entre pantallas).
4. **Semana**: el PDF se lee como ventana rodante de 7 dias ("Esta semana" = ultimos 7 dias, vs los 7 anteriores), igual que el grafico actual. ¿Confirmas rodante (recomendado, cero cambios de RPC) o quieres semana calendario lunes-domingo (requiere cambiar RPC)?
5. **Periodos Mes y 90 dias**: ¿los 4 indicadores siguen al selector (rotulos "Hoy / Este periodo / Periodo anterior / Pedidos del periodo") o los KPIs quedan siempre en semana y solo cambia el grafico? Recomiendo que sigan al selector con rotulos dinamicos ("Ultimos 30 dias", "Ultimos 90 dias") — en vez de "Esta semana/Semana anterior".
6. **"Sin N/D"**: cuando la semana anterior fue $0 y la actual > 0, ¿mostramos "Sin ventas la semana anterior" (recomendado; sin porcentaje inventado) o "+100%" como hoy? Si ambas son $0: "Sin ventas" en gris.
7. **Variantes por rol**: Inicio hoy lo ve cualquier usuario interno. ¿Misma pantalla para todos, ocultando cada bloque segun permiso (atencion->Pedidos/Despacho/Inventario; Vender primero y stock bajo->`inventario`; vendedores->`reportes`) y mostrando para vendedor solo SUS cifras (RLS/RPC ya lo hacen)? Recomiendo SI, un solo layout con bloques condicionados; el despachador sin `pedidos` ve solo lo que tiene permiso, y si no tiene ninguno, un resumen minimo/bienvenida.
8. **Tarjetas de atencion**: (a) "Por preparar" = solo Approved (9 en el PDF) mientras el badge de Despacho suma Approved+En preparacion (11): ¿se deja asi, con el subtitulo explicando? Recomiendo SI. (b) Stock bajo: ¿contar lotes con stock 0 y `incomplete` como R4a (`<40`), o excluir agotados? Recomiendo igual que R4a por consistencia con el KPI de Productos. (c) Destinos: Pedidos tab "Por aprobar", Despacho, Productos con chip/orden stock bajo (¿agregamos el parametro de URL en R4a/R6?). (d) Si las tres estan en 0: ¿estado "Todo al dia" en una sola tarjeta? Recomiendo SI.
9. **Auto-actualizacion** ("se actualiza solo"): ¿polling cada 60 s + al volver a la pestana (recomendado, simple, sin realtime) o realtime de `orders`? Recomiendo polling; se pausa con la pestana oculta y se elimina el boton Refrescar.
10. **Ultimos pedidos**: ¿5 filas de todos los estados salvo Borrador (recomendado), o incluir Cancelados? Click en fila -> detalle del pedido (`/pedidos/:id`) o panel lateral de Pedidos. Recomiendo detalle existente.
11. **Vender primero**: ¿4 lotes con stock > 0 y `entry_date` mas antiguo, sin umbral minimo de dias (como el PDF) o solo >= 24 dias (`AGED_LOT_DAYS`)? Recomiendo mostrar los 4 mas antiguos y resaltar el chip desde 24 dias (consistente con Productos); si no hay lotes, estado vacio "Sin lotes en bodega".
12. **Top 5 productos/clientes de hoy**: el PDF no los incluye; ¿los retiramos de Inicio (siguen disponibles en Reportes)? Recomiendo SI.
13. **Zona horaria**: ¿autorizas que verifiquemos `get_sales_trend` entre 18:00-24:00 hora SV y, si falla, lo corrijamos en R6b (misma migracion)? Recomiendo SI (hay que simular `now()` en SQL antes de afirmar que es bug).
14. **Mobile**: el PDF no define nada. Recomiendo: atencion apilada (3 tarjetas full-width), Ventas con metricas 2x2 y grafico full-width, listas apiladas, sin tabla. ¿Ok o prefieres revisar mockup antes?

### Ready for Proposal

Si, tras responder al menos 1, 2, 3, 4, 5 y 7 (las demas tienen recomendacion por defecto). Con 1-2 = SI, 3 = SI y 4 = rodante, el proposal de R6a no depende de nada pendiente de BD.
