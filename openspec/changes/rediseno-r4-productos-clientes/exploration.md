## Exploration: rediseno-r4-productos-clientes (Productos + Clientes, lista)

Fuente: PDF "Rediseño del sistema - PedidosWA.pdf" paginas 7 (Productos, "06/10") y 8 (Clientes, "07/10"). Rama base: origin/main (sin R3b).

### Current State

**Rutas** (`src/AdminApp.tsx`, `src/ui/layout/navSections.ts`): `/inventario` -> `ProductManagementView` (gate `canView('inventario')`), `/clientes` -> `CustomerListView` (gate `canView('clientes')`). Ambos con `mobilePrimary`. "Hacer pedido" hoy = `useOrderStore.setCustomer(c)` + `navigate('/catalogo')`.

**Productos** (`src/ui/features/products/ProductManagementView.tsx`, 1362 lineas, monolito):
- Estado local (`useState`), NO usa `productStore` (ese es del catalogo). Paginacion 20/pagina con selector de limite + Load More mobile. Busqueda con debounce sobre name/brand/caliber/quality/shipment_number.
- Tabs `active | quarantine | history` (cuarentena y historial de importaciones Excel).
- Acciones: Agregar producto (`AddProductModal`, permiso `inventario.can_create`), Exportar todo / Plantilla / Importar Excel (`useInventoryImport`, `exportUtils`, xlsx), edicion inline de stock (`updateStock`) y precio (`updatePrice`), historial por producto (`ProductHistoryModal`), toggle disponible/no disponible (status `unavailable`), imagen por producto (`ProductImageControl`, `canEdit = inventario.can_edit`).
- Fila: stock coloreado (>10 verde, >0 ambar, 0 rojo, umbral hardcodeado), shipment_number + sku_sintetico, imagen + nombre + marca + categoria, calidad + calibre, entry_date, dias en bodega (`calcDaysInStorage`, solo texto), precio. Orden cliente-side por calibre (!). 
- `Product` (`productService.ts`): id, status('active'|'incomplete'|'unavailable'), name, category_id (+`product_categories.name`), brand, caliber, quality, shipment_number, sku_sintetico, last_import_id, entry_date, available_quantity, price, image_url, created_at.
- `productService.getInventoryStats` solo devuelve `activeCount` + `quarantineCount` (conteos). No hay stock total, valor en bodega ni stock bajo.
- Tests: SOLO `useInventoryImport.test.ts`, `AddProductModal.image.test.tsx`, `ProductImageControl.test.tsx`, `productImage.test.ts` y mencion en `AdminApp.test.tsx`. La vista principal NO tiene test de caracterizacion.

**Clientes** (`src/ui/features/customers/CustomerListView.tsx`, 845 lineas):
- Estado en `customerStore` (zustand): `filters {hideGuests:true por defecto, status, price_type, department}`, page/totalCount/totalPages/hasMore. PAGE_SIZE=20; desktop `Pagination`, mobile `LoadMoreButton`. NO es URL-as-state.
- Toolbar: busqueda (debounce 300, ilike en 8 columnas), boton Filtros (status, price_type, department), Nuevo cliente, checkbox "ocultar invitados" (spec CGV-01..03).
- Tabla: Empresa (+GuestBadge/LinkedBadge), Contacto, Telefono (+WhatsApp solo al hover en desktop; `openWhatsApp` de `whatsappUtils`), Departamento, Lista(price_type)/Estado, Vendedor (`<select>` inline si `canAssignSeller`, `handleAssignSeller` -> `customerService.updateCustomerSeller`), Acciones (editar, historial `CustomerHistoryModal`, `CustomerLinkControls` vinculo cuenta de tienda, boton Pedido).
- Modal crear/editar con identificacion, codigo interno, email, depto, municipio, direccion, price_type, notas (`useCustomerManagement`).
- `Customer`: business_name, contact_name, phone, address, department, municipality, identification_number, internal_code, notes, status('activo'|'inactivo'), price_type('empleado'|'cliente'|'mayoreo'), source('whatsapp'|null), email, auth_user_id, linked_at, assigned_seller_id (+`seller.full_name`), created_at, deleted_at.
- Tests: `CustomerListView.test.tsx`, `.email.test.tsx`, `CustomerLinkControls`, `LinkStoreAccountModal`, `useCustomerManagement(.email)`, `customerService(.link)`, `customerStore` (~10 archivos). Cobertura razonable de vinculo/email/invitados; poca de layout.
- Desactivar/"Dar de baja" cliente: existe `status` y `deleted_at` en el modelo (revisar si `updateCustomer` lo expone en UI via modal).

**i18n**: `customers` y `products` estan en la lista de deuda `PENDING_TRANSLATION_NAMESPACES` del trinquete (`src/config/enLocalePlaceholders.test.ts`); `public/locales/en/common.json` tiene ~2150 `[EN]` en total. Hay strings hardcodeados en espanol en ambas vistas ("Agregar producto", "Sin asignar", "Vendedor:", "Sin depto", "Asignando...", titles "Ver Historial"). Nuevas claves deben nacer con ingles real; si R4 traduce todo el namespace, se puede sacar de la lista (cuesta mucho: ver Riesgos).

### Reutilizable de R1/R2/R3a (en esta rama)

- Primitivas `src/ui/components`: Button, Badge (variant+dot), StatusBadge, Card, PageHeader, Tabs, Checkbox, RowActionsMenu (popover/sheet, tones default/primary/destructive, separatorBefore, disabledReason), SidePanel, Avatar, Banner, Pagination, LoadMoreButton, Skeleton, InputField (isSearch), SelectField, FilterBar, ConfirmModal.
- Patron lista de pedidos (`src/ui/features/orders/list/`): `orderListParams.ts` (parse/serialize URL, `ORDER_PAGE_SIZE=25`), `useOrderTabCounts` (conteos globales independientes de filtros), `OrdersToolbar`, `BulkActionBar`, `AssignSellerModal`/`useAssignSeller`/`assignSeller.ts` (`isAssignableSeller`), `useSellerOptions` (usuarios activos + asignables), `OrdersFooter`, `OrderCard`, `ordersTableParts`, `ordersListI18n.test.ts`.
- `dispatchParams.ts` y SidePanel de R3a para URL-as-state.
- Servicios utiles: `orderService` filtra por `customer_id` (la lista de pedidos ya acepta `?customer_id=`), `reportService.CustomerReportItem.last_order_at` (RPC BI `bi_reports_rpcs` calcula MAX(created_at) por cliente).

### PDF: Productos (pagina 7)

- Eyebrow "OPERACION", titulo "Productos", descripcion "Inventario por lote. El stock que se ve aqui es el que el cliente ve disponible en la tienda."
- Acciones header: secundario "Importar o exportar" (un solo boton, menu/modal) y primario "+ Registrar lote".
- 4 KPIs: Stock total ("1,745 cajas", "Suma de los 15 productos"), Valor en bodega ("$43,093", "Stock x precio base"), Stock bajo ("2 productos", "Menos de 40 cajas"), 24 dias o mas ("5 lotes", "Conviene venderlos primero").
- Chips de categoria con conteo: Todos 15, Frutas 6, Frutas tropicales 5, Citricos 3, Berries 1. Busqueda "producto, codigo o lote". Boton "Ordenar: menos stock" (selector de orden).
- Tabla: PRODUCTO (foto + nombre + codigo mono `VV-90S-2611-01` + "finca . categoria"), STOCK (numero grande serif + "cajas" + barra de progreso; rojo + "Stock bajo" bajo el umbral), LOTE (`EMB-2611-01` + "Ingreso el 18 nov"), CALIDAD (chip Segunda/Primera/Premium/Cat 1/Cat 2 + "Calibre 90S"), EN BODEGA (chip "26 dias", resaltado ambar/rojo para >=24), PRECIO ("$29.00" + "por caja"), ACCIONES (menu ...).
- Menu fila: Ver detalle del lote, Ajustar stock, Editar producto, Cambiar precio, Cambiar foto, Historial de movimientos, y separado en rojo "Dar de baja".
- Sin paginacion, estado vacio ni mobile visibles en el PDF (solo 8 filas de 15; "Las fotos son ilustrativas"). Sidebar: grupos OPERACION / PLANILLA / ADMINISTRACION y link "Tienda en linea" (shell ya hecho en R1).

### PDF: Clientes (pagina 8)

- Eyebrow "OPERACION", titulo "Clientes", descripcion "Cada cliente tiene una lista de precios y un vendedor que lo atiende."; accion primaria "+ Nuevo cliente".
- Banner ambar: "Ningun cliente tiene vendedor asignado. Los pedidos web de estos clientes quedan sin responsable." con boton oscuro "Asignar en grupo".
- Chips: Todos 11, Mayoreo 5, Cliente 5, Empleado 1 (conteos por price_type); busqueda "empresa, contacto o telefono"; checkbox "Ocultar invitados" (marcado).
- Tabla: EMPRESA Y CONTACTO (avatar con iniciales + razon social en negrita + contacto debajo; sin contacto = solo nombre), TELEFONO (+503 2245-6789 + boton WhatsApp circular verde siempre visible), CIUDAD, LISTA DE PRECIOS (chips: Mayoreo azul, Cliente verde, Empleado rosa; Empleado con nota "Compras se descuentan en planilla"), VENDEDOR ("Sin asignar" en rojo), ACCIONES (menu ...).
- Menu fila: Hacer pedido (primario), Asignar vendedor, Historial de pedidos, Editar cliente, separador, "Desactivar" (rojo).
- Click en el nombre abre el perfil (R5, fuera de R4: solo dejar el enlace/ruta preparado o diferido).
- Sin paginacion, estado vacio, ni mobile visibles. No hay KPIs ni tabs de estado.

### Gap analysis (dato del PDF vs modelo actual)

| Dato PDF | Existe hoy | Nota |
|---|---|---|
| Foto, nombre, marca, categoria, calibre, calidad, lote (shipment_number), codigo (sku_sintetico), entry_date, stock (available_quantity), precio | SI | `image_url`, `product_categories.name` |
| "finca" (Valle Verde, Campo Sol...) | PARCIAL | Hoy `brand` (columna "Marca"); asumir finca = brand |
| Dias en bodega | SI (derivado de entry_date) | falta resaltado >=24 |
| Stock total / Valor en bodega (stock x price) | NO como agregado | requiere SUM sobre todo el catalogo: RPC/aggregate o query cliente-side (pagina completa); definir alcance (activos+incomplete, excluir unavailable historicos) |
| Stock bajo (umbral 40) | NO | umbral hardcodeado en 10 en UI actual; PDF dice "<40 cajas" -> sin config por tenant |
| Lotes >=24 dias (conteo) | Derivable | `COUNT(entry_date <= now()-24d)` |
| Chips de categoria con conteo | PARCIAL | `product_categories` + `getCategories()`; conteo por categoria es nuevo (group by) |
| Barra de progreso del stock | NO | falta denominador (stock inicial/capacidad); NO existe columna -> pregunta |
| Orden "menos stock" | NO | hoy orden fijo shipment DESC en server (+ calibre cliente-side) |
| Unidad "cajas" | NO | `unit_label` i18n dice "Uds"; no hay columna unidad |
| Menu: Ver detalle del lote | NO | no hay pantalla/panel de detalle de lote |
| Menu: Ajustar stock / Cambiar precio / Cambiar foto / Historial | SI (inline/modal) | pasar a items del menu |
| Menu: Editar producto | NO | solo existe crear (`AddProductModal`); editar campos del lote no existe |
| Menu: Dar de baja | PARCIAL | `status='unavailable'` (toggle). Semantica "baja" vs "no disponible": pregunta |
| "Importar o exportar" unificado, "Registrar lote" | SI (3 botones + AddProductModal) | reagrupar; renombrar "Agregar producto" -> "Registrar lote" (i18n) |
| Tabs cuarentena/historial | SI (no aparecen en PDF) | PRESERVAR; PDF no dice donde viven |
| Clientes: razon social, contacto, telefono, WhatsApp, vendedor, price_type, ciudad | SI | "Ciudad" = `municipality` (no `department`): confirmar |
| Conteos por price_type (Todos/Mayoreo/Cliente/Empleado) | NO | 3-4 count queries o RPC; respetar hideGuests |
| Banner "ningun cliente sin vendedor" + conteo | NO | `count where assigned_seller_id IS NULL`. Texto PDF "Ningun cliente tiene vendedor asignado" es caso extremo; definir variante "N clientes sin vendedor" |
| "Asignar en grupo" (clientes) | NO | hay asignacion individual (`updateCustomerSeller`); en grupo es nuevo (loop o RPC con tope); hay patron de pedidos en lote (`useAssignSeller`/`BulkActionBar`). Permiso `canAssignSeller` |
| Nota "Compras se descuentan en planilla" (Empleado) | NO | texto estatico por price_type='empleado' |
| Avatar iniciales | SI | `Avatar` |
| Click en nombre -> perfil | NO (R5) | ruta de perfil no existe |
| Desactivar cliente | PARCIAL | `status` activo/inactivo existe; accion directa en menu es nueva (hoy via modal editar) |
| Historial de pedidos | SI | `CustomerHistoryModal` (o `/pedidos?customer_id=`) |
| Estado vacio / paginacion / mobile | NO en PDF | reusar patrones actuales + R2 (`Pagination`, `OrderCard`-like cards) |

**Veredicto DB**: R4 puede ser **solo frontend** si se acepta: (a) KPIs de Productos calculados con un fetch agregado de columnas (id,available_quantity,price,entry_date,category_id) por tenant (escala: cientos de lotes, aceptable) y (b) conteos de Clientes por `count head:true` (patron de `countTabCounts`). Un RPC (`get_inventory_summary`, `get_customer_counts`) seria mas correcto a escala pero implica migracion + rollback + RLS (`get_auth_tenant_id()`); sin RPC nada rompe. Nada del PDF exige columnas nuevas SALVO: umbral de stock bajo configurable, barra de progreso (denominador), unidad, y "Editar producto".

### Approaches

1. **R4a Productos + R4b Clientes, frontend-only, dos PRs secuenciales** — cada pantalla con su hook de params URL (`productListParams`, `customerListParams`), componentes extraidos del monolito, RowActionsMenu, KPIs/chips via queries ligeras.
   - Pros: PRs revisables (la vista de Productos tiene 1362 lineas y cero tests de caracterizacion), riesgo aislado, cada una cierra con sus specs; consistente con R2a/R2b/R3a.
   - Cons: dos ciclos SDD; el shell/primitivas compartidas (stat cards, chip filters) se extraen en R4a.
   - Effort: Medium + Medium.
2. **R4 en un solo cambio (Productos + Clientes juntos)**
   - Pros: un ciclo, tokens/KPI/Chips compartidos de una vez.
   - Cons: diff enorme (~2200 lineas tocadas + i18n), mezcla dominios inventario/clientes, mas dificil verificar; poca cobertura previa de Productos.
   - Effort: High.
3. **R4 con RPCs de agregados (DB + frontend), 3 sub-cambios (R4-DB, R4a, R4b)**
   - Pros: KPIs/conteos correctos y baratos a escala, umbral configurable posible.
   - Cons: migracion + rollback + RLS + tests SQL; mas superficie de riesgo; el PDF no lo exige hoy.
   - Effort: High.

### Recommendation

**Approach 1**: R4a Productos primero (mas riesgo: monolito sin tests -> primero tests de caracterizacion de lista/edicion inline/cuarentena/importar, luego rediseno), luego R4b Clientes (asignacion en grupo reutilizando patron R2b). Frontend-only con consultas agregadas ligeras; dejar RPC como mejora posterior si el volumen lo pide. Dejar la ruta de perfil (R5) como no implementada: el nombre del cliente sera texto/enlace deshabilitado hasta R5 (o enlace a historial). Umbral de stock bajo = constante exportada unica (40) documentada, sin config por tenant.

### Risks

- ProductManagementView: 1362 lineas sin caracterizacion; funcionalidades ocultas (cuarentena, historial de importaciones, modal resumen de importacion, plantilla Excel, edicion inline stock/precio, toggle disponibilidad, imagen por grupo name+caliber+quality). Exige tests de caracterizacion antes de refactor (Strict TDD).
- Features que NO aparecen en el PDF pero deben preservarse: tabs cuarentena/historial, plantilla, export completo, `incomplete` status, borrado/limpieza, `sku_sintetico` PENDIENTE, filtros FilterState (category/caliber/brand/quality/shipment) del service.
- KPIs: "Stock total / valor" sobre todo el inventario, no la pagina visible; semantica con `unavailable` historicos (`last_import_id`), `incomplete` y stock negativo (`allow_negative_stock` migracion) puede distorsionar totales.
- Orden "menos stock" y paginacion server-side: hoy hay orden cliente-side por calibre que rompe con paginado; el nuevo orden debe ir al servidor (`order('available_quantity')`).
- `price_list` de customers se elimino (2026-03-02) y se uso `price_type`: no confundir; chips Mayoreo/Cliente/Empleado = `price_type`.
- Clientes: invitados (`source='whatsapp'`) ocultos por defecto: los conteos de chips deben respetar `hideGuests`; asignar vendedor en grupo debe ignorar invitados o definir regla; RLS/`canAssignSeller`; vinculo de cuenta (CustomerLinkControls) y email no estan en el menu del PDF: donde viven? (preservar).
- Asignacion en grupo = N updates (sin RPC transaccional): reporte de fallos parciales (patron `summarizeAssignResult`).
- i18n: `customers` y `products` en deuda [EN]; nuevas claves requieren ingles real; reescribir las vistas implica mover strings hardcodeados a i18n. Sacar los namespaces de la lista requiere traducir cientos de claves (fuera de alcance salvo decision).
- Tailwind v4: usar `max-w-[Nrem]`, tokens de `src/ui/styles/index.css`; `html.theme-panel`. Colores de chips (azul/rosa/ambar) pueden no existir como tokens.
- Mobile no esta en el PDF: decidir cards (patron OrderCard) o scroll horizontal.
- 194 archivos de test en repo; la suite actual de customers (~10 archivos) puede romperse con el rediseno del markup (`CustomerListView.test.tsx`).

### Ready for Proposal

Si, tras responder las preguntas. Recomendado proponer primero `rediseno-r4a-productos`; R4b Clientes en cambio aparte.

### Preguntas para el usuario (con recomendacion)

1. Split: ¿R4a Productos y R4b Clientes en cambios separados? Rec: SI, Productos primero.
2. Datos de KPI (stock total, valor, stock bajo, 24+ dias) y conteos de chips: ¿frontend-only con consultas agregadas ligeras, o RPCs nuevos en DB? Rec: frontend-only ahora, RPC despues si escala.
3. Umbral de "stock bajo": PDF dice < 40 cajas; hoy la UI usa 10. ¿Constante global 40 o configurable por tenant? Rec: constante 40 sin config.
4. Barra de progreso bajo el stock: no hay stock inicial/capacidad. ¿La omitimos, la calculamos relativa al maximo de la pagina/catalogo, o agregamos columna? Rec: relativa al mayor stock del catalogo (sin DB), documentada.
5. Unidad "cajas": ¿asumimos cajas para todo (texto fijo) o se mantiene "Uds"? Rec: "cajas" via i18n, sin columna.
6. "Finca" bajo el nombre del producto: ¿es el campo `brand` (Marca)? Rec: SI, mostrar brand.
7. "Ver detalle del lote" y "Editar producto": no existen. ¿Los implementamos en R4a (panel lateral / modal de edicion) o los omitimos del menu hasta otra fase? Rec: omitir "Editar producto" y mapear "Ver detalle del lote" al historial/panel existente; confirmar.
8. "Dar de baja": ¿equivale a marcar `status='unavailable'` (reversible) como el toggle actual? Rec: SI, con ConfirmModal, y "Reactivar" cuando ya esta baja.
9. Tabs de Cuarentena e Historial de importaciones (no aparecen en el PDF): ¿se mantienen como tabs sobre la lista, o pasan al boton "Importar o exportar"? Rec: mantener como Tabs (Inventario / Cuarentena / Importaciones) sin cambios funcionales.
10. Edicion inline de stock/precio: el PDF la mueve al menu ("Ajustar stock", "Cambiar precio"). ¿Se abren como modal pequeno desde el menu (mismas reglas/auditoria)? Rec: SI, modal/popover; sin edicion inline en la tabla.
11. Orden y filtros de Productos: ¿URL-as-state (`?cat=&q=&orden=&page=`) como Pedidos/Despacho, y paginacion 25 o la actual 20? Rec: URL-as-state, 25/pagina, selector de orden (menos stock, mas dias en bodega, mas reciente).
12. Filtros avanzados existentes (calibre, marca, calidad, embarque en `FilterState`): el PDF solo muestra categoria y busqueda. ¿Los quitamos de la UI? Rec: omitirlos de la UI nueva pero dejar el service intacto.
13. Clientes - "Ciudad": ¿mostrar `municipality`, `department` o "municipio, depto"? Rec: municipality con fallback a department.
14. Banner "sin vendedor": ¿se muestra siempre que haya clientes sin vendedor ("N clientes sin vendedor...") o solo cuando es la totalidad? Rec: siempre que N>0 con el conteo, solo si `canAssignSeller`.
15. "Asignar en grupo" (clientes): ¿abre selector con checkboxes + vendedor y actualiza N clientes sin RPC (con reporte de fallos), o crear RPC transaccional? Rec: UI con seleccion + `updateCustomerSeller` en lote (patron R2b), excluye invitados.
16. Menu de cliente: "Editar cliente" abre el modal actual; ¿donde quedan "Vincular cuenta de tienda", email y estado? Rec: items extra en el mismo menu (Vincular cuenta) y badges se conservan.
17. "Desactivar" cliente: ¿cambia `status='inactivo'` con ConfirmModal (reactivable desde Editar), sin tocar `deleted_at`? Rec: SI.
18. Click en el nombre del cliente (perfil = R5): ¿en R4b se enlaza a `/clientes/:id` aun inexistente, a `/pedidos?customer_id=`, o queda sin enlace hasta R5? Rec: sin enlace (texto) hasta R5; "Historial de pedidos" -> `/pedidos?customer_id=`.
19. Filtros del listado de clientes: el PDF no muestra status ni departamento (los hay hoy). ¿Se retiran de la UI? Rec: retirar boton Filtros; estado inactivo visible con chip/atenuado y chip "Inactivos" opcional.
20. Mobile: el PDF no define. ¿Tarjetas apiladas (patron OrderCard) para ambas listas? Rec: SI, con RowActionsMenu en modo sheet.
21. i18n: ¿exigimos ingles real solo para claves nuevas (ratchet) o traducimos completos `products`/`customers` para sacarlos de la deuda? Rec: solo claves nuevas; deuda queda.
22. Nota "Compras se descuentan en planilla" para lista Empleado: ¿texto fijo bajo el chip? Rec: SI, via i18n.
