## Exploration: rediseno-r7-empleados (Empleados de PLANILLA)

Fuente: PDF "Rediseño del sistema - PedidosWA.pdf", pantalla "10/10" (p.11 del PDF, ultima). Rama base: `feat/rediseno-r6a-inicio` (R6a commiteada, no mergeada a main al momento de explorar). El PDF NO muestra mobile, estados vacios/loading/error, ni el formulario de alta/perfil.

### Resolucion de la ambiguedad "empleado"

La pantalla 10/10 es **Empleados de planilla** (modulo `planilla_empleados`), NO usuarios internos ni clientes tipo empleado. Evidencia: vive en la seccion **PLANILLA** del sidebar (Empleados / Incidencias / Historial y reportes), el subtitulo dice "Las personas en planilla. Desde aqui se registran sus incidencias y anticipos", y las columnas son Departamento / Ingreso / Sueldo (datos de `planilla_empleados`). La gestion de usuarios/roles/invitaciones esta en "Usuarios y roles" (seccion ADMINISTRACION, `/equipo`, `/administrar/roles`, `/planilla/permisos`) y NO tiene pantalla en el PDF. Por lo tanto **R7 no toca roles, user_profiles, Edge Functions de usuarios ni permission_matrix**: los riesgos de "edicion de roles / ultimo admin" del encargo no aplican (ver Riesgos). Tampoco hay "clientes tipo empleado" en esta pantalla: es el modulo de nomina (EMP-YYYY-NNN, DUI, ISSS/AFP, sueldo, anticipos).

### PDF: Empleados (10/10) — descripcion completa

Shell R1 (sidebar verde, "Empleados" activo en PLANILLA, topbar con breadcrumb "Teknergy / Empleados", campana, avatar CG). Notas laterales del PDF: departamento identificado por color; anticipos activos visibles en cada persona; registrar incidencias y anticipos desde "..."; resumen arriba (personal, departamentos, anticipos); si falta un dato se muestra guion (—).

1. **Header** (estilo PageHeader con eyebrow): eyebrow "PLANILLA", H1 serif "Empleados", descripcion "Las personas en planilla. Desde aqui se registran sus incidencias y anticipos." A la derecha: boton secundario **"Importar desde Excel"** (icono upload) + primario verde oscuro **"+ Nuevo empleado"**.
2. **4 KPIs** (StatCard):
   - "En planilla" **15** / "Todos activos"
   - "Por departamento" **5** / "Ventas, Bodega, Logistica, Finanzas y Administracion" (lista de nombres)
   - "Anticipos activos" **$160.00** / "2 empleados" (suma de saldos o cuotas? ver pregunta 4)
   - "Nuevos" **0** / "Ingresaron este mes"
3. **Filtros**: chips por departamento con conteo — `Todos 15` (seleccionado, relleno verde oscuro), `Bodega 4`, `Ventas 3`, `Logistica y Despacho 4`, `Finanzas 2`, `Administracion 2`. A la derecha buscador "Buscar por nombre o codigo". (Nota: la suma de chips = 15 pero hay filas con "Contabilidad y Finanzas" -> ver pregunta sobre nombres de depto). **No hay chips de estado** (Activo/Inactivo/Liquidado).
4. **Tabla** (columnas EMPLEADO, DEPARTAMENTO, INGRESO, SUELDO, ESTADO, ACCIONES; header con fondo verde palido):
   - EMPLEADO: avatar circular con iniciales + nombre completo (bold) + **cargo debajo** (ya no hay columna Cargo ni codigo EMP visible). Si tiene anticipo activo, tercera linea roja: "Anticipo activo . cuota de $50.00".
   - DEPARTAMENTO: pastilla de color por departamento (Administracion morado, Contabilidad y Finanzas rosa, Bodega azul, Ventas amarillo, Logistica y Despacho verde).
   - INGRESO: fecha "18 abr 2019" o "—".
   - SUELDO: "$900.00" serif/bold alineado a la derecha o "—".
   - ESTADO: pastilla verde "Activo".
   - ACCIONES: boton "..." por fila. 8 filas visibles; sin paginacion visible.
5. **Menu de fila** (popover, "..."): Ver perfil (resaltado), Registrar incidencia, Registrar anticipo, Editar datos, separador, **Dar de baja** (rojo/destructivo).
6. Sin selector de quincena en la pantalla (hoy lo trae el header de `PlanillaLayout`).

### Current State

**Ruta/archivos**: `/planilla/empleados` -> `EmpleadosListView.tsx` (462 lin) dentro de `PlanillaLayout` (`AdminApp.tsx:292`, roles admin/preparador/aprobador). Detalle/alta fuera del layout: `/planilla/empleados/nuevo` (admin, preparador) y `/planilla/empleados/:id` (+aprobador) -> `EmpleadoDetailView.tsx` (974 lin, form completo, menu "..." con Activar/Inactivar/Liquidar/Eliminar). Nav: `navSections.ts` seccion `planilla`: `empleados` (gate `canView('planilla_empleados')`), grupo `incidencias` (9 hijos: horas-extras, viaticos, incapacidades, anticipos, descuentos, vacaciones, permisos-empleados, bonificaciones, otros-ingresos) y `historial` (quincenas, calculo, exportaciones, reportes, reportes-bi, asistente). **El sidebar R1 ya coincide con el PDF** (Empleados / Incidencias / Historial y reportes).

**`PlanillaLayout.tsx`** (184 lin): header sticky comun (eyebrow `breadcrumb_modulo`, H1 + descripcion de `ROUTES[]`, selector de quincena `showQuincena`) que envuelve a TODAS las vistas de planilla (`/planilla/*` salvo detalle/nuevo). Para `/planilla/empleados` pinta el H1 "Empleados" + `empleados.header_desc` + selector de quincena. El PDF tiene su propio header en-pagina (eyebrow+H1+desc+acciones) y sin selector -> **conflicto de layout compartido** que afecta a las otras ~17 vistas de planilla (aun sin redisenar).

**Lista actual** (`EmpleadosListView`):
- 4 indicadores: Total, Activos, Inactivos (`getIndicadores`: 4 `count` head sobre `planilla_empleados`, `deleted_at is null`) y "Nuevos" = altas dentro de la **quincena seleccionada** (fallback 30 dias). Fallo de indicadores -> banner + "—".
- Toolbar: buscador (nombre, cargo, depto, codigo, codigo manual — `ilike or` server-side, debounce 300), segmentado de estado `Todos/Activo/Inactivo/Liquidado`, "Limpiar filtros", boton "Importar" (`ImportarEmpleadosModal`, 386 lin, Excel -> RPC `confirmar_importacion_empleados`), "Nuevo empleado" (solo `can_create`).
- Tabla (>=lg): Empleado (avatar+nombre+**codigo**), Cargo, Departamento (pastilla coloreada via catalogo `planilla_departamentos.color_key` -> `getColorClasses`, 7 colores), Ingreso (`fmtFecha`), Sueldo (`fmtSueldo`, "—" si null), Estado (`StatusBadge` Approved/Delivered/Cancelled), chevron. **Click en fila navega al perfil; NO hay menu "..." por fila ni acciones rapidas.**
- Mobile (<lg): tarjetas + `LoadMoreButton` (acumula pagina); desktop: `Pagination` (PAGE_SIZE 20, `fetchPage`). Estados: skeleton, error con Reintentar, vacio (buscar vs sin empleados). Estado persistido en el store (search/filtro sobreviven al volver del detalle — QA gap #7, cubierto por e2e).
- Permisos UI: `usePermission('planilla_empleados')` -> `can_create` oculta Nuevo/Importar. `can_edit/can_delete` NO se usan en la lista.

**Store** `planillaEmpleadosStore.ts` (146 lin): zustand, paginacion server-side con guard de carrera `requestCounter`, `filters: {estado?}`, `indicadores`. **Servicio** `planillaEmpleadosService.ts` (512 lin): `getEmpleados(page, q, {estado})` (`select *`), `getIndicadores`, `getEmpleadosPorDepartamento()` (solo activos, agrupa en cliente, ya existe y NO se usa en la lista), `createEmpleado`/`updateEmpleado`, RPC `eliminar_empleado` (soft-delete), `register_indemnizacion`, documentos (bucket privado), `confirmarImportacion`.

**Modelo `Empleado`**: `estado: activo|inactivo|liquidado`, `departamento` = **texto libre** que debe coincidir con `planilla_departamentos.nombre` (el color se resuelve por nombre), `cargo` texto, `fecha_ingreso: string` (non-null en el tipo; el PDF muestra "—" -> migracion `relajar_obligatoriedad_campos_empleado` puede haber relajado; verificar), `sueldo_mensual: number|null`, `codigo` (EMP-YYYY-NNN, RPC atomico) y `codigo_empleado_manual`.

**Anticipos** (`planilla_anticipos`): `estado activo|saldado`, `monto_total`, `numero_cuotas`, `monto_cuota` (cuota vigente), `monto_pagado`; saldo derivado en cliente (`monto_total - monto_pagado`). `anticiposService.getActivosPorEmpleado(id)` (por empleado) y `getTodos()` (todos) — **no existe agregado por empleado en el listado** (el "Anticipo activo . cuota de $50" y el KPI "$160.00 / 2 empleados" requieren un query/RPC nuevo o `getTodos()` filtrado en cliente). `AnticipoModal` (props: `empleados`, `quincenaActivaFechaInicio/Fin`, `onClose`, `onSaved`) **no acepta empleado preseleccionado** y solo se monta desde `AnticiposView`; `anticipos` es ruta admin/preparador (aprobador NO).

**"Registrar incidencia"**: no existe un concepto unico; "Incidencias" es un grupo de 9 modulos (horas extras, viaticos, incapacidades, anticipos, descuentos, vacaciones, permisos, bonificaciones, otros ingresos), cada uno con su vista y modal propios, sin deep-link por empleado (`useSearchParams`/`location.state` no se usan en esas vistas).

**Baja**: hay DOS mecanismos hoy en el detalle: (a) cambiar `estado` (Inactivar/Liquidar, `updateEmpleado`, con alerta de compromisos activos IMPL-83) y (b) **Eliminar** = RPC `eliminar_empleado` (soft-delete, solo admin, falla con mensaje si tiene movimientos). "Dar de baja" del PDF no equivale 1:1 a ninguno (ver pregunta 6).

**Permisos**: recurso `planilla_empleados`: admin all; preparador_planilla view/create/edit/export (sin delete/approve); aprobador view/export/approve. Datos sensibles (DUI, sueldo en detalle) con `SensitiveField`. RLS por tenant.

**Tests**: `EmpleadosListView.test.tsx` (172 lin, 5 `it`: 4 indicadores, Nuevo con/sin permiso, vacio, badge depto + sueldo), `EmpleadoDetailView.test.tsx` (316), `empleadosExcelUtils.test.ts` (285), e2e `empleados.spec.ts` (listado+indicadores; persistencia de busqueda). Estos tests hardcodean "4 indicadores" y textos actuales -> se reescriben. Hay tests de `navSections`, `Badge`, `StatCard`, `FilterChips`, `RowActionsMenu`, `Tabs`, `SidePanel`, `PageHeader`.

### Primitivas reutilizables (R1-R6a, todas commiteadas en la rama actual)

| Primitiva | Uso en Empleados |
|---|---|
| `PageHeader` (eyebrow/title/description/actions) | Encaja casi 1:1 (eyebrow "PLANILLA", acciones Importar + Nuevo). `icon` opcional. |
| `StatCard` (label/value/hint/tone/hintTone) | 4 KPIs. "Por departamento" y "Anticipos activos" funcionan con `hint` (texto). |
| `FilterChips` (value/label/count) | Chips de departamento con conteo (soporta `count` y `count` string). |
| `RowActionsMenu` (items con `tone: destructive`, `separatorBefore`, `disabled+disabledReason`, `presentation: popover/sheet`) | Menu "..." exacto del PDF (Ver perfil / Registrar incidencia / Registrar anticipo / Editar datos / separador / Dar de baja). `sheet` para mobile. |
| `Avatar` (iniciales, `fotoUrl`) | Reemplaza el circulo manual `initials()` (y `Empleado.foto_url` ya existe). |
| `Badge`/`StatusBadge` | Estado "Activo"; pastilla de depto sigue con `getColorClasses` (7 colores del catalogo; el PDF usa paleta equivalente — ver pregunta 8). |
| `Pagination`, `LoadMoreButton`, `Banner`, `PageLoader`, `Skeleton`, `ConfirmModal` | Ya usados; ConfirmModal para "Dar de baja". |
| `SidePanel` | Opcional: "Registrar incidencia/anticipo" como panel en vez de navegar. |
| `useMediaQuery`, `Tabs` | Mobile / no necesarios. |
| `InputField isSearch` | Buscador. |
| `useDepartamentosStore` | Catalogo de deptos (nombre + color_key) ya compartido. |

### Brecha PDF vs actual

| Elemento | PDF | Actual | Esfuerzo |
|---|---|---|---|
| Header | Eyebrow PLANILLA + H1 serif + descripcion + Importar/Nuevo a la derecha, dentro de la pagina | H1/desc/selector quincena en `PlanillaLayout` sticky; Importar/Nuevo dentro de la toolbar de la tabla | Medio (toca layout compartido) |
| Selector de quincena | No aparece | Presente en header compartido; "Nuevos" depende de el | Decision (preg. 2) |
| KPIs | En planilla / Por departamento / Anticipos activos $ / Nuevos (este mes) | Total / Activos / Inactivos / Nuevos (quincena) | Medio (2 KPIs nuevos; `getEmpleadosPorDepartamento` existe; anticipos requiere query) |
| Filtros | Chips por departamento con conteo + buscador | Segmentado por estado + buscador; sin filtro por depto | Medio (`departamento` en `EmpleadoFilters`, conteos por depto) |
| Filtro de estado (Inactivo/Liquidado) | No aparece | Presente | Decision (preg. 3) |
| Columna Empleado | Avatar + nombre + cargo; sin codigo visible | Avatar + nombre + codigo; cargo en columna aparte | Bajo |
| Anticipo activo en fila | Linea roja "Anticipo activo . cuota de $X" | No existe | Medio-alto (dato nuevo por empleado) |
| Pastilla depto | Color por depto | Ya existe (catalogo) | Bajo |
| Ingreso/Sueldo/Estado | "—" si falta; sueldo serif | Ya "—" para sueldo; `fmtFecha` sin guard de null | Bajo |
| Acciones | Menu "..." (5 items) | Sin menu; click de fila navega | Medio (RowActionsMenu + wiring) |
| Ver perfil / Editar datos | Dos items | Un solo detalle editable | Bajo (ambos -> `/planilla/empleados/:id`; "Editar" podria abrir en modo edicion — preg. 5) |
| Registrar incidencia | Item de menu | No existe por empleado; 9 tipos | Alto (preg. 5) |
| Registrar anticipo | Item de menu | Solo desde AnticiposView | Medio (preseleccion de empleado) |
| Dar de baja | Item rojo | Inactivar/Liquidar/Eliminar en detalle | Medio (semantica, preg. 6) |
| Mobile | No definido | Tarjetas + Cargar mas | Mantener + RowActionsMenu `sheet` |
| i18n | n/a | Claves `empleados.*` existentes (EN ratchet) | Bajo-medio |

### Approaches

1. **R7a — Lista fiel al PDF con datos existentes + menu "..." parcial** — PageHeader en-pagina, 4 StatCards (Anticipos activos via query nuevo simple), FilterChips por departamento con conteos, nueva columna Empleado (nombre+cargo), `RowActionsMenu` con Ver perfil / Editar datos / Registrar anticipo / Dar de baja; "Registrar incidencia" como submenu o diferido.
   - Pros: entrega visible rapida; reutiliza todas las primitivas; sin migraciones si el agregado de anticipos se calcula en cliente.
   - Cons: PlanillaLayout sigue duplicando header (hay que resolverlo o ocultarlo para esta ruta); incidencia incompleta.
   - Effort: Medium.

2. **R7 completo en una sola entrega** (incluye anticipo activo por fila, incidencia con selector de tipo, preseleccion de empleado en `AnticipoModal` y modales de incidencia, baja con ConfirmModal).
   - Pros: pantalla 100% del PDF.
   - Cons: toca 9 modales/vistas de incidencias (alto riesgo de regresion, sin tests de vistas), mezcla UI con semantica de baja (impacto en calculo de planilla), PR enorme. Contra el patron R4a/R6a (partir en "a").
   - Effort: High.

3. **Solo restyle visual (sin menu ni anticipos)** — header/KPIs/chips/tabla sin acciones nuevas.
   - Pros: casi cero riesgo funcional, sin backend.
   - Cons: incumple 3 de los 5 puntos clave del PDF (anticipos visibles, acciones desde "...").
   - Effort: Low.

### Recomendacion

**Approach 1 como R7a**, acotado asi: (a) header en-pagina con `PageHeader` y ajuste de `PlanillaLayout` para no duplicarlo en `/planilla/empleados` (flag `ownHeader` en `ROUTES`, sin tocar las demas vistas); (b) 4 StatCards; (c) `FilterChips` por departamento con conteos + buscador; (d) tabla/tarjetas nuevas con `Avatar` y linea "Anticipo activo . cuota"; (e) `RowActionsMenu` con Ver perfil, Editar datos, Registrar anticipo (preseleccion en `AnticipoModal` con prop opcional `empleadoInicial` — cambio aditivo), Registrar incidencia (**navega al modulo elegido** — submenu o modal selector de tipo — sin modificar los modales de incidencia en esta fase) y Dar de baja (ConfirmModal reutilizando `updateEmpleado({estado})` + alerta de compromisos del detalle). **R7b** (despues): deep-link/preseleccion en los demas modulos de incidencia, y restyle del perfil/formulario si el cliente lo pide (el PDF no lo muestra).
Datos nuevos: un RPC/vista de solo lectura `get_anticipos_activos_por_empleado` (empleado_id, saldo, monto_cuota) o, minimo, `anticiposService.getTodos()` filtrado en cliente (suficiente para ~15-200 empleados); departamentos con conteo via `getEmpleadosPorDepartamento` ampliado (incluye todos los estados que el filtro permita). Sin migraciones de esquema de empleados.

### Riesgos

- **Layout compartido (`PlanillaLayout`)**: es el header de ~17 vistas no redisenadas; cambiarlo globalmente rompe sus tests/UI. Solo una excepcion por ruta (aditivo). El selector de quincena desaparece de Empleados si se sigue el PDF -> "Nuevos" pasa de "quincena" a "este mes" (cambio de semantica documentada en QA CA5/IMPL-2; cubrir con tests y decidir con el cliente).
- **Semantica de "Dar de baja"**: inactivar/liquidar afecta el calculo de planilla (horas del reloj, anticipos activos, compromisos — IMPL-83); `eliminar_empleado` es irreversible-ish (soft-delete, admin-only). Un item rojo de un click es riesgoso: exigir ConfirmModal, respetar `can_edit`/`can_delete`/rol admin y mostrar la advertencia de compromisos.
- **Permisos por rol**: `aprobador_planilla` solo ve (sin edit/create): el menu debe ocultar/deshabilitar (`disabledReason`) Editar/Registrar anticipo/Dar de baja segun `usePermission('planilla_empleados')`; `anticipos` es ruta solo admin/preparador. Hoy la lista no usa `can_edit/can_delete`.
- **Sueldo visible en lista**: ya lo era (columna Sueldo); el PDF lo mantiene. No hay `SensitiveField` en la lista; confirmar que aprobador debe verlo (hoy lo ve).
- **Dato de anticipos por fila**: sin agregado, N+1 o `getTodos()` sin paginar; definir fuente unica (saldo vs cuota; preg. 4).
- **Chips de departamento**: `departamento` es texto libre; empleados con depto fuera del catalogo o null (PDF: algunas filas sin color/"—") deben agruparse como "Sin departamento"; el PDF mezcla "Contabilidad y Finanzas" (fila) con chip "Finanzas 2" -> inconsistencia de datos de ejemplo.
- **Tests existentes** hardcodean 4 indicadores/textos: reescritura + e2e `empleados.spec.ts`. i18n: nuevas claves con ratchet [EN] (`enLocalePlaceholders`).
- **Rama**: R6a aun no esta en main; R7 depende de primitivas ya commiteadas (`StatCard`, `FilterChips`, `RowActionsMenu`), por lo que bastaria ramificar desde R6a o desde main tras el merge (recordar: push a main aplica migraciones a PRODUCCION — R7a recomendado sin migraciones).
- **Roles/ultimo admin/usuarios**: NO aplica a esta pantalla (no edita `user_profiles.role`). Restriccion global: la cuenta demo `kalexis.velasquez@yopmail.com` es un usuario auth, no un `planilla_empleados`; esta pantalla no crea/borra usuarios, asi que no se ve afectada — aun asi no ejecutar flujos de "Dar de baja"/eliminar contra datos reales en pruebas.

### Preguntas para el usuario (con recomendacion)

1. **Alcance**: confirmo que "Empleados" del PDF es el modulo de **planilla** (personas en nomina), no "Usuarios y roles" ni clientes tipo empleado. ¿Correcto? *Recomiendo: si; usuarios/roles queda fuera (el PDF no lo muestra).*
2. **Selector de quincena**: el PDF lo omite en Empleados. ¿Lo quitamos de esta pantalla (y "Nuevos" pasa a "ingresaron este mes" calendario)? *Recomiendo: si, quitarlo solo aqui (flag por ruta) y definir "Nuevos" = mes calendario.*
3. **Filtro por estado (Inactivo/Liquidado)**: el PDF solo muestra chips de departamento. ¿Conservamos un acceso a inactivos/liquidados (p. ej. segundo grupo de chips o select) o el listado muestra solo activos? *Recomiendo: conservar un filtro de estado secundario (select compacto "Estado") para no perder acceso a liquidados; por defecto "Activos" como en el KPI "En planilla".*
4. **KPI "Anticipos activos $160.00 / 2 empleados"**: ¿es la suma de **saldos pendientes** o de **cuotas**? (la fila muestra "cuota de $50"). *Recomiendo: suma de saldo pendiente (`monto_total - monto_pagado`) de anticipos `activo`; la fila muestra la cuota vigente.*
5. **"Registrar incidencia"** desde la fila: hay 9 tipos de incidencia. ¿Submenu de tipos, modal selector de tipo, o ir al modulo de incidencias? ¿"Editar datos" = abrir el perfil directamente en edicion? *Recomiendo R7a: submenu/selector que navega al modulo del tipo elegido con el empleado preseleccionado solo para Anticipo; "Editar datos" y "Ver perfil" al detalle (el detalle ya es editable); preseleccion en los demas tipos en R7b.*
6. **"Dar de baja"**: ¿equivale a Inactivar (reversible), Liquidar (con indemnizacion) o Eliminar (soft-delete admin)? *Recomiendo: ConfirmModal que ofrezca Inactivar (default) y Liquidar; "Eliminar" queda solo en el perfil (admin).*
7. **Anticipos por fila**: ¿aceptamos calcular en cliente con `getTodos()` (sin migracion) o creamos un RPC/vista de lectura? *Recomiendo: cliente en R7a (volumen bajo); RPC solo si crece.*
8. **Paleta de departamentos**: el catalogo tiene 7 colores; el PDF usa pastillas morado/rosa/azul/amarillo/verde (compatibles). ¿Mantener el catalogo actual sin tocarlo? *Recomiendo: si (cero cambios de datos).*
9. **Codigo EMP**: el PDF ya no muestra el codigo en la fila (solo se busca por el). ¿Se quita de la fila o se deja como texto tenue? *Recomiendo: fiel al PDF, quitarlo de la fila; sigue buscable y visible en el perfil.*
10. **Mobile** (no esta en el PDF): *Recomiendo: tarjetas actuales + `RowActionsMenu presentation="sheet"` y chips con scroll horizontal.*
11. **Layout del header**: ¿OK usar un flag por ruta en `PlanillaLayout` (aditivo) en vez de redisenar el layout para todo planilla ahora? *Recomiendo: si; el resto de planilla se redisena en rondas posteriores.*
12. **Division**: ¿R7a (lista + menu + KPIs, sin migraciones) y R7b (preseleccion en demas incidencias / perfil)? *Recomiendo: si.*

### Ready for Proposal

Si, con las preguntas 2, 3, 5 y 6 resueltas (definen alcance de menu/baja y layout). El resto tiene defaults recomendados. Sin migraciones ni cambios de RLS en R7a.
