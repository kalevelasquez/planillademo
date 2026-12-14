# Store Web Orders Specification (F2)

## Purpose

Carrito local y creación segura de pedidos web `Pending` (pago contra entrega) con `store_create_order`.

## Requirements

### Requirement: Carrito local

El carrito MUST vivir en el cliente (persistido localmente) y MUST NOT ser fuente de verdad de precios. MUST permitir agregar varios ítems de una vez, sumando a lo existente, con tope de 30 líneas y cantidad por línea limitada a 500; lo que no entre MUST reportarse.

#### Scenario: Agregar y recalcular
- GIVEN un carrito vacío
- WHEN el usuario agrega 2 unidades de un producto Disponible
- THEN el carrito muestra 2 ítems y total estimado

#### Scenario: Producto Agotado
- GIVEN un producto `Agotado`
- WHEN intenta agregarlo
- THEN la UI lo impide

#### Scenario: Agregar varios y sumar
- GIVEN un carrito con 2 unidades de A
- WHEN se agregan en lote 3 de A y 1 de B
- THEN A queda en 5, B en 1

#### Scenario: Clamp de cantidad
- GIVEN un carrito con 400 de A
- WHEN se agregan 300 de A
- THEN A queda en 500

#### Scenario: Tope de 30 líneas
- GIVEN un carrito con 29 líneas
- WHEN se agregan 3 productos nuevos en lote
- THEN entra 1 y se reportan 2 que no entraron

### Requirement: Identidad derivada del servidor

`store_create_order` MUST requerir usuario autenticado y MUST derivar tenant y cliente de `auth.uid()`. MUST ignorar cualquier tenant/cliente/seller enviados en el payload.

#### Scenario: Anon rechazado
- GIVEN un anon
- WHEN llama `store_create_order`
- THEN error de autorización

#### Scenario: Tenant falsificado
- GIVEN un payload con `tenant_id` de otro tenant
- WHEN se ejecuta
- THEN la orden se crea con el tenant derivado de `auth.uid()` (o se rechaza)

#### Scenario: Cliente falsificado
- GIVEN un payload con `customer_id` ajeno
- WHEN se ejecuta
- THEN la orden se asocia al cliente de `auth.uid()`

#### Scenario: Tienda deshabilitada
- GIVEN el tenant con `store_enabled=false`
- WHEN un cliente llama el RPC
- THEN se rechaza sin crear orden

### Requirement: Precio y lote recalculados

El RPC MUST recalcular precios desde `products.price` ignorando precios del cliente, y MUST usar el lote activo más antiguo. MUST NOT descontar stock en Pending.

#### Scenario: Precio manipulado
- GIVEN payload con `price: 0.01` para un producto de 10.00
- WHEN se crea el pedido
- THEN el ítem y el total usan 10.00

#### Scenario: Lote más antiguo
- GIVEN dos lotes activos con distinta antigüedad y stock suficiente en el más antiguo
- WHEN se crea el pedido
- THEN el ítem referencia el lote más antiguo (`entry_date` ascendente, sin fecha al final, luego `created_at`)

#### Scenario: Cantidad parte lotes
- GIVEN el lote más antiguo con stock 3 y el siguiente con stock 4
- WHEN se pide una cantidad de 5
- THEN el pedido tiene 2 ítems en lotes distintos: 3 en el más antiguo y 2 en el siguiente, cada uno al precio de su lote
- AND el total es la suma de cantidad por precio de cada ítem, calculado en el servidor

#### Scenario: Lotes sin stock o inactivos
- GIVEN lotes del grupo con stock 0, inactivos o sin precio
- WHEN se reparte la cantidad
- THEN esos lotes se omiten

#### Scenario: Stock sin descuento
- GIVEN stock 10 y pedido de 3
- WHEN se crea Pending
- THEN el stock sigue en 10

### Requirement: Estado y origen

La orden MUST crearse con `status='Pending'`, `origin='web'`, `seller_id=NULL` y numeración `PED-` compartida con pedidos internos.

#### Scenario: Orden creada
- GIVEN un pedido válido
- WHEN se crea
- THEN existe con Pending, origin web, seller NULL y número `PED-` consecutivo

#### Scenario: Pedido interno intacto
- GIVEN un vendedor crea un pedido interno
- WHEN se guarda
- THEN `origin='interno'` y su `seller_id` es el vendedor

### Requirement: Validación de entrada y límites

El RPC MUST rechazar: carrito vacío, cantidad <= 0 o no entera, cantidad sobre el máximo por ítem, más ítems que el máximo, productos duplicados, productos inexistentes/inactivos/de otro tenant, y exceso del límite de pedidos Pending por cliente.

#### Scenario: Carrito vacío
- GIVEN `items=[]`
- WHEN se llama
- THEN error y sin orden

#### Scenario: Cantidad inválida
- GIVEN cantidad 0, -1 o 1.5
- WHEN se llama
- THEN error y sin orden

#### Scenario: Cantidad sobre el límite
- GIVEN cantidad mayor al máximo configurado
- WHEN se llama
- THEN error y sin orden

#### Scenario: Demasiados ítems
- GIVEN más ítems que el máximo
- WHEN se llama
- THEN error y sin orden

#### Scenario: Producto de otro tenant
- GIVEN un `product_id` de otro tenant
- WHEN se llama
- THEN error y sin orden

#### Scenario: Spam de pendientes
- GIVEN un cliente en el límite de Pending
- WHEN crea otro
- THEN se rechaza

### Requirement: Stock total insuficiente

Si la suma del stock vendible de los lotes del grupo es menor que la cantidad pedida (incluye Agotado), el RPC MUST rechazar TODO el pedido, sin crear orden ni consumir número de pedido. El mensaje MUST ser genérico ("No hay suficiente disponibilidad de <producto>, probá con una cantidad menor") y MUST NOT revelar cantidades disponibles, ni en el mensaje ni en el detalle del error. La validación definitiva contra stock real ocurre además al aprobar (con bloqueo de filas).

#### Scenario: Agotado en servidor
- GIVEN un producto con stock 0
- WHEN se incluye en el pedido
- THEN error genérico y sin orden

#### Scenario: Stock total menor a lo pedido
- GIVEN un grupo con stock total 17 repartido en 3 lotes
- WHEN se pide 18
- THEN se rechaza con el mensaje genérico, sin dígitos de la cantidad disponible, y sin orden

#### Scenario: Una línea insuficiente rechaza todo
- GIVEN un pedido con una línea válida y otra con stock insuficiente
- WHEN se llama el RPC
- THEN no se crea ninguna orden (ni ítems) ni se consume número de pedido

#### Scenario: Exactamente todo el stock
- GIVEN un grupo con stock total 17
- WHEN se pide 17
- THEN se crea el pedido con un ítem por lote (3 lotes) y sin descontar stock

## Batch E: canal de pedido (delta)

### Requirement: [WOE-01] Canal del pedido

Las órdenes web MUST tener `channel` con valores `tienda` o `whatsapp` (CHECK, default `tienda`) y MUST mantener `origin='web'` en ambos canales. `store_create_order` MUST aceptar el canal solo con esos valores; cualquier otro MUST rechazarse.

#### Scenario: Checkout logueado clásico
- GIVEN un cliente logueado que hace checkout normal
- WHEN se crea el pedido
- THEN `channel='tienda'`, `origin='web'`, Pending (comportamiento previo intacto)

#### Scenario: Logueado por WhatsApp
- GIVEN un logueado usa "Pedir por WhatsApp"
- WHEN se crea
- THEN `channel='whatsapp'`, `origin='web'`, cliente de su cuenta

#### Scenario: Canal inválido
- GIVEN un canal "foo"
- WHEN se llama `store_create_order`
- THEN error y sin orden

#### Scenario: Regresión del refactor
- GIVEN la lógica FIFO extraída a función interna
- WHEN se ejecutan los tests C1/D1 y escenarios de este spec
- THEN todos siguen pasando (precio, lotes, límites, stock genérico, tope por cliente)

#### Scenario: Pedido interno intacto
- GIVEN un pedido interno
- WHEN se guarda
- THEN `origin='interno'` y `channel='tienda'` por default sin efecto
