# Delta for Store Web Orders

## MODIFIED Requirements

### Requirement: Carrito local

El carrito MUST vivir en el cliente (persistido localmente) y MUST NOT ser fuente de verdad de precios. MUST permitir agregar varios ítems de una vez, sumando a lo existente, con tope de 30 líneas y cantidad por línea limitada a 500; lo que no entre MUST reportarse.
(Previously: solo se agregaba un producto por vez.)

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
