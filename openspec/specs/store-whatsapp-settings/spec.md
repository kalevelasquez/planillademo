# Store WhatsApp Settings Specification (Batch E)

## Purpose

Número de WhatsApp del negocio, configurable desde el panel (sin deploy) y legible públicamente solo para el tenant con tienda habilitada.

## Requirements

### Requirement: [WAS-01] Almacenamiento y validación del número

El número MUST guardarse en `tenants.store_whatsapp`, normalizado a `503XXXXXXXX` (8 dígitos SV; prefijo 503 opcional en la entrada), con CHECK en BD. Un valor vacío MUST significar "sin número configurado". MUST NOT existir un número por defecto en código (`CONTACT.SALES_WHATSAPP` deja de usarse para pedidos).

#### Scenario: Normalización al guardar
- GIVEN el admin ingresa "7777 2397" o "+503 7777-2397"
- WHEN guarda
- THEN se almacena `50377772397`

#### Scenario: Número inválido
- GIVEN el admin ingresa "123", letras o más de 8 dígitos locales
- WHEN guarda
- THEN se rechaza con mensaje de validación y no se modifica el valor previo

#### Scenario: Vaciar el número
- GIVEN un número configurado
- WHEN el admin lo deja vacío y guarda
- THEN se guarda como vacío/NULL y la tienda deja de mostrar el botón

### Requirement: [WAS-02] Edición solo admin

La RPC de escritura MUST exigir rol admin del tenant y MUST derivar el tenant de `auth.uid()`, ignorando cualquier tenant del payload. Un usuario no admin, un cliente de tienda y anon MUST ser rechazados.

#### Scenario: Admin edita
- GIVEN un admin autenticado
- WHEN guarda un número válido
- THEN `tenants.store_whatsapp` de su tenant se actualiza

#### Scenario: No admin
- GIVEN un vendedor sin rol admin
- WHEN llama la RPC o ve la sección
- THEN se rechaza (y la UI no muestra el campo editable)

#### Scenario: Cliente de tienda o anon
- GIVEN un cliente de tienda o un anon
- WHEN llama la RPC de escritura
- THEN error de autorización y sin cambios

#### Scenario: Tenant falsificado
- GIVEN un admin del tenant A con `tenant_id` del tenant B en el payload
- WHEN guarda
- THEN solo el tenant A puede resultar modificado (o se rechaza); B no cambia

### Requirement: [WAS-03] Lectura pública acotada

La RPC anon de lectura MUST devolver únicamente el número del tenant con `store_enabled` y `is_active`, y NADA más (sin otras columnas del tenant). Para cualquier otro tenant MUST devolver vacío.

#### Scenario: Tenant de tienda
- GIVEN el tenant con tienda habilitada y número configurado
- WHEN anon llama la RPC
- THEN recibe solo el número normalizado

#### Scenario: Tienda deshabilitada u otro tenant
- GIVEN un tenant con `store_enabled=false` o distinto del de tienda
- WHEN anon llama la RPC
- THEN recibe vacío, sin error que revele su existencia

#### Scenario: Sin datos extra
- GIVEN la respuesta de la RPC
- WHEN se inspecciona
- THEN no contiene otras columnas de `tenants`

### Requirement: [WAS-04] Botón oculto sin número y vista previa en panel

Si el número está vacío o la lectura falla, la tienda MUST NOT mostrar "Pedir por WhatsApp". El panel SHOULD mostrar una vista previa del link `wa.me` del número ingresado.

#### Scenario: Sin número
- GIVEN `store_whatsapp` vacío
- WHEN el cliente abre el carrito
- THEN no hay botón "Pedir por WhatsApp"

#### Scenario: Vista previa
- GIVEN el admin escribe un número válido
- WHEN revisa el campo
- THEN ve el link `https://wa.me/503XXXXXXXX`
