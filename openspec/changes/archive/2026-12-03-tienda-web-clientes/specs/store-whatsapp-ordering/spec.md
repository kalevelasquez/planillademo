# Store WhatsApp Ordering Specification (Batch E, front)

## Purpose

Botón "Pedir por WhatsApp": crea un pedido `Pending` (canal whatsapp) y abre el chat del negocio con el pedido prellenado, para invitados y clientes con sesión.

## Requirements

### Requirement: [WAO-01] Datos del invitado y validación de teléfono

Para un visitante sin sesión, el formulario MUST pedir nombre, teléfono y dirección (obligatorios). El teléfono MUST ser SV de 8 dígitos (prefijo 503 opcional) y MUST normalizarse a `503XXXXXXXX` con el mismo algoritmo que SQL. MUST incluir un campo honeypot invisible y el widget Turnstile.

#### Scenario: Teléfono con y sin prefijo
- GIVEN "7777-2397" y "+503 7777 2397"
- WHEN se validan
- THEN ambos normalizan a `50377772397`

#### Scenario: Teléfono inválido
- GIVEN "1234567" o 9 dígitos locales
- WHEN el invitado intenta enviar
- THEN se muestra error de campo y no se llama al servidor

#### Scenario: Campos faltantes
- GIVEN nombre o dirección vacíos
- WHEN intenta enviar
- THEN error de campo y sin llamada al servidor

### Requirement: [WAO-02] Cliente con sesión

Con sesión de tienda, el formulario MUST precargar nombre, teléfono y dirección de su cuenta, y el pedido MUST crearse con `store_create_order` (canal `whatsapp`) asociado a su cuenta, sin Turnstile ni creación de invitado.

#### Scenario: Precarga
- GIVEN un cliente logueado con datos en su cuenta
- WHEN pulsa "Pedir por WhatsApp"
- THEN ve los datos precargados y el pedido queda en su cuenta con `channel='whatsapp'`

#### Scenario: Visible en Mis pedidos
- GIVEN el pedido creado por un logueado vía WhatsApp
- WHEN abre `/cuenta`
- THEN lo ve con su estado

#### Scenario: Sin invitado para logueado
- GIVEN un cliente logueado
- WHEN crea el pedido por WhatsApp
- THEN no se crea ni reutiliza ningún cliente invitado

### Requirement: [WAO-03] Contenido del mensaje

El mensaje MUST generarse con un util puro: ítems con cantidad, total marcado "estimado, sujeto a confirmación", nombre, dirección y, si el pedido se creó, el número `PED-`. MUST NOT contener comillas dobles problemáticas ni caracteres sin codificar; MUST codificarse con `encodeURIComponent`.

#### Scenario: Pedido creado
- GIVEN un carrito de 2 ítems y pedido `PED-000123`
- WHEN se arma el mensaje
- THEN incluye ambos ítems con cantidad, el total "estimado, sujeto a confirmación" y `PED-000123`

#### Scenario: Sin número de pedido
- GIVEN falla técnica sin número
- WHEN se arma el mensaje
- THEN incluye ítems y total estimado, sin número `PED-`

#### Scenario: Caracteres especiales
- GIVEN un producto con tildes, `&`, `#` o saltos de línea
- WHEN se arma la URL
- THEN queda correctamente codificada

### Requirement: [WAO-04] Límite de URL

Si la URL excede el umbral definido, el mensaje MUST resumirse (p. ej. cantidad de ítems, total y número `PED-`, sin listar todos), sin truncar a mitad de un ítem ni perder el número de pedido.

#### Scenario: Carrito grande
- GIVEN 30 ítems con nombres largos
- WHEN se arma la URL
- THEN la URL queda bajo el umbral, conserva total y `PED-`

#### Scenario: Carrito chico
- GIVEN 2 ítems
- WHEN se arma el mensaje
- THEN no se resume

### Requirement: [WAO-05] Navegación segura en iOS

Tras el `await` de la creación, el front MUST abrir WhatsApp con `window.location.assign` y MUST NOT usar `window.open` tras el `await`. El destino MUST ser `https://wa.me/<número de BD>`.

#### Scenario: Navegación
- GIVEN un pedido creado
- WHEN termina el `await`
- THEN se invoca `location.assign` con la URL `wa.me` y el mensaje

#### Scenario: Doble clic
- GIVEN una creación en curso
- WHEN el usuario pulsa de nuevo
- THEN el botón está deshabilitado y no se crea un segundo pedido

### Requirement: [WAO-06] Comportamiento ante fallas

Ante un error técnico (red, 5xx, Edge Function caída o sin secretos), el front MUST abrir WhatsApp igual, sin número de pedido. Ante un error de negocio (stock, validación, tope por teléfono/tenant, captcha inválido), MUST mostrar el mensaje y MUST NOT abrir WhatsApp. El carrito MUST conservarse en ambos casos y MUST vaciarse solo tras creación exitosa.

#### Scenario: Error técnico
- GIVEN la Edge Function responde 500 o no hay red
- WHEN el invitado envía
- THEN se abre WhatsApp con el mensaje sin `PED-`

#### Scenario: Stock insuficiente
- GIVEN stock insuficiente
- WHEN envía
- THEN muestra el mensaje genérico de disponibilidad y no abre WhatsApp

#### Scenario: Tope o captcha
- GIVEN el teléfono con 3 `Pending` o captcha inválido
- WHEN envía
- THEN muestra el mensaje correspondiente y no abre WhatsApp

#### Scenario: Éxito vacía carrito
- GIVEN creación exitosa
- WHEN se abre WhatsApp
- THEN el carrito local se vacía

### Requirement: [WAO-07] Mensaje de total estimado, sin fuga

La UI y el mensaje MUST NOT revelar stock disponible. El total MUST presentarse siempre como estimado; el total oficial es el del servidor.

#### Scenario: Error de stock sin cantidades
- GIVEN rechazo por stock
- WHEN se muestra el mensaje
- THEN no contiene cantidades disponibles
