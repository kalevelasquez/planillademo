# Store Reorder Specification

## Purpose

Repetir un pedido del historial contra el catálogo actual, por `product_key`.

## Requirements

### Requirement: Repetir suma al carrito con precio actual

"Repetir pedido" MUST resolver cada ítem por `product_key` contra el catálogo actual (nunca por id de lote), agregar al carrito existente (sumando) los ítems Disponibles con la cantidad original y mostrar el precio actual. MUST mostrar al cliente su carrito y MUST NOT crear ningún pedido. El servidor sigue recalculando precio y stock al hacer checkout.

#### Scenario: Todo disponible
- GIVEN un pedido con 3 productos disponibles y carrito vacío
- WHEN pulsa "Repetir pedido"
- THEN el carrito tiene 3 líneas con las cantidades originales y precios actuales

#### Scenario: Carrito con contenido
- GIVEN un carrito con 2 unidades de A y un pedido con 3 de A
- WHEN repite
- THEN A queda en 5 (se suma, no se reemplaza)

#### Scenario: Precio cambió
- GIVEN un producto cuyo precio subió desde el pedido
- WHEN repite
- THEN el carrito usa el precio actual, no el histórico

### Requirement: Ítems no disponibles informados

Los ítems cuya key no exista en el catálogo actual o estén Agotados MUST NOT agregarse y MUST listarse al cliente por nombre. Un renombre o cambio de calibre/calidad en el inventario MUST tratarse como "ya no disponible" (limitación documentada).

#### Scenario: Parcialmente disponible
- GIVEN un pedido con 1 producto agotado y 2 disponibles
- WHEN repite
- THEN se agregan 2 y se muestra "N productos ya no están disponibles: <lista>"

#### Scenario: Producto renombrado
- GIVEN un producto cuyo nombre cambió en la carga de Excel
- WHEN repite
- THEN aparece en la lista de no disponibles

#### Scenario: Nada disponible
- GIVEN ningún ítem disponible
- WHEN repite
- THEN el carrito no cambia y se informa la lista completa

#### Scenario: Pedido de staff
- GIVEN un pedido creado por un vendedor con descuentos
- WHEN el cliente repite
- THEN se usan cantidades y precios actuales del catálogo, nunca totales ni descuentos históricos

### Requirement: Límites al repetir

Repetir MUST respetar el tope de 30 líneas del carrito y el clamp de 500 por línea, e informar los ítems que no entraron. Al consultar el catálogo MUST usar a lo sumo 30 keys por llamada.

#### Scenario: Carrito casi lleno
- GIVEN un carrito con 28 líneas y un pedido de 5 productos nuevos
- WHEN repite
- THEN entran 2 y se informan 3 que no entraron
