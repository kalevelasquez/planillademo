# Store Public Catalog Specification (F1)

## Purpose

Catálogo público vía RPCs anon, seguro, agrupado, sin exponer datos internos.

## Requirements

### Requirement: Solo tenants habilitados

`store_list_products` y `store_get_product` MUST devolver datos únicamente de tenants con `store_enabled=true`, validado en servidor.

#### Scenario: Tenant habilitado
- GIVEN tenant con `store_enabled=true`
- WHEN anon llama `store_list_products`
- THEN recibe sus productos

#### Scenario: Tenant no habilitado
- GIVEN tenant con `store_enabled=false` o inexistente
- WHEN anon llama el RPC con ese tenant
- THEN recibe lista vacía o error y ningún dato

### Requirement: Solo columnas seguras

La respuesta MUST incluir únicamente: nombre, calibre, calidad, precio, imagen, estado de disponibilidad. MUST NOT incluir stock exacto, costos, proveedor, lotes ni IDs internos de lote.

#### Scenario: Payload mínimo
- GIVEN producto con costo y stock 37
- WHEN anon lo consulta
- THEN el JSON no contiene `cost`, `stock`, lote ni proveedor
- AND solo expone `Disponible` o `Agotado`

#### Scenario: Acceso directo a tablas
- GIVEN un anon
- WHEN hace `select` directo sobre `products`/`inventory_lots`
- THEN RLS devuelve 0 filas

### Requirement: Agrupación y disponibilidad

Los productos MUST agruparse por nombre+calibre+calidad. El estado MUST ser `Disponible` si el stock agregado > 0, si no `Agotado`. Productos inactivos MUST NOT aparecer.

#### Scenario: Agrupación
- GIVEN dos lotes del mismo nombre+calibre+calidad
- WHEN anon lista el catálogo
- THEN aparece una sola tarjeta

#### Scenario: Agotado
- GIVEN un grupo con stock total 0
- WHEN anon lo lista
- THEN aparece con estado `Agotado`

#### Scenario: Producto inactivo
- GIVEN un producto inactivo
- WHEN anon lista
- THEN no aparece

#### Scenario: Detalle inexistente
- GIVEN un id que no pertenece al tenant habilitado
- WHEN anon llama `store_get_product`
- THEN no obtiene datos

### Requirement: Helper único de product_key

La clave de producto MUST derivarse de nombre+calibre+calidad mediante una única función determinística (`store_product_key`) usada por el catálogo, el historial y la consulta batch. MUST ser idéntica a la clave que el catálogo expone hoy.

#### Scenario: Misma clave en todos lados
- GIVEN un grupo nombre+calibre+calidad
- WHEN aparece en el catálogo y en un ítem del historial
- THEN ambos tienen el mismo `product_key`

#### Scenario: Lote distinto, misma clave
- GIVEN el lote original reemplazado por uno nuevo con otra marca o embarque
- WHEN se calcula la clave
- THEN no cambia

### Requirement: Consulta batch por keys

`store_get_products_by_keys(p_tenant_id, p_keys)` MUST ser invocable por anon, aceptar como máximo 30 keys y devolver, para tenants con `store_enabled=true`, solo los grupos activos con el mismo contrato de columnas seguras del catálogo (precio vigente y disponibilidad). MUST NOT exponer stock exacto, costos, proveedor ni lotes. Keys ausentes MUST omitirse sin error.

#### Scenario: Keys válidas
- GIVEN 3 keys de grupos activos
- WHEN anon llama el RPC
- THEN recibe 3 registros con precio actual y disponibilidad

#### Scenario: Key inexistente
- GIVEN una key cuyos lotes están inactivos o renombrados
- WHEN se consulta
- THEN no se devuelve registro para esa key y no hay error

#### Scenario: Más de 30 keys
- GIVEN 31 keys
- WHEN se llama
- THEN error y ningún dato

#### Scenario: Tenant deshabilitado
- GIVEN `store_enabled=false`
- WHEN anon llama el RPC
- THEN lista vacía o error, sin datos

#### Scenario: Payload mínimo
- GIVEN un grupo con costo y stock
- WHEN se consulta por key
- THEN el JSON no contiene `cost`, `stock`, lote ni proveedor
