# Admin Order Duplicate Specification

## Purpose

Duplicar un pedido en el admin resolviendo cada ítem contra el inventario activo actual.

## Requirements

### Requirement: Resolver por identidad de producto

Duplicar MUST resolver cada ítem por (nombre, calibre, calidad) contra los lotes activos actuales, eligiendo el lote vigente más antiguo (FIFO), y MUST NOT reutilizar lotes `unavailable` ni inactivos.

#### Scenario: Lote reemplazado
- GIVEN un ítem cuyo lote original fue reemplazado por uno activo con la misma identidad
- WHEN se duplica
- THEN el ítem usa el lote activo actual

#### Scenario: Lote unavailable
- GIVEN un lote conservado como `unavailable` por historial
- WHEN se duplica
- THEN no se usa ese lote

### Requirement: Precio vigente

El pedido duplicado MUST usar el precio ACTUAL del lote resuelto, no el histórico ni el negociado.

#### Scenario: Precio cambió
- GIVEN un producto que costaba 10 y hoy cuesta 12
- WHEN se duplica
- THEN el ítem usa 12

### Requirement: Ítems omitidos informados

Los ítems sin lote activo equivalente MUST NOT descartarse en silencio: se omiten y se informan al usuario (`skipped`) con su nombre.

#### Scenario: Producto ya no existe
- GIVEN un pedido con 3 productos, uno sin lote activo
- WHEN se duplica
- THEN se agregan 2 y se informa el omitido

#### Scenario: Ninguno disponible
- GIVEN ningún ítem resoluble
- WHEN se duplica
- THEN no se crea pedido y se informa la lista completa
