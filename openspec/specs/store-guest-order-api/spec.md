# Store Guest Order API Specification (Batch E, servidor)

## Purpose

Creación segura de pedidos `Pending` por invitados anónimos vía Edge Function `store-guest-order` (Turnstile + honeypot) y RPC DEFINER solo service_role. Fuera de alcance: bot de WhatsApp y OTP de teléfono.

## Requirements

### Requirement: [WAG-01] Turnstile obligatorio

La Edge Function MUST verificar el token contra `siteverify` antes de cualquier escritura. Token ausente, vacío, inválido, expirado o reutilizado MUST rechazarse sin crear pedido ni cliente. Si faltan los secretos, MUST responder error técnico sin crear nada.

#### Scenario: Sin token
- GIVEN una petición sin token
- WHEN llega a la función
- THEN rechazo de captcha, sin pedido ni cliente

#### Scenario: Token inválido
- GIVEN `siteverify` responde `success=false`
- WHEN se procesa
- THEN rechazo, sin escritura

#### Scenario: Token válido
- GIVEN `siteverify` responde `success=true` y datos válidos
- WHEN se procesa
- THEN se llama la RPC y se devuelve el número `PED-`

#### Scenario: Secretos ausentes
- GIVEN la función sin secreto de Turnstile
- WHEN llega una petición
- THEN error técnico (5xx) y sin escritura

### Requirement: [WAG-02] Honeypot

Si el campo honeypot trae valor, la función MUST rechazar sin crear nada y SHOULD no revelar el motivo.

#### Scenario: Bot llena el honeypot
- GIVEN honeypot con texto
- WHEN llega la petición
- THEN no se crea pedido ni cliente

### Requirement: [WAG-03] RPC sin acceso público

La RPC de invitado MUST ejecutarse solo con service_role: sin GRANT a `anon` ni `authenticated`. MUST resolver el tenant en el servidor (tienda habilitada y activa) ignorando tenant del payload, y MUST rechazar si `store_enabled` o `is_active` es falso.

#### Scenario: Llamada directa de anon
- GIVEN un anon con la clave pública
- WHEN llama la RPC directamente
- THEN permiso denegado

#### Scenario: Llamada directa de authenticated
- GIVEN un usuario autenticado cualquiera
- WHEN llama la RPC
- THEN permiso denegado

#### Scenario: Tenant falsificado
- GIVEN un payload con otro `tenant_id`
- WHEN se ejecuta
- THEN el pedido usa el tenant de la tienda, o se rechaza

#### Scenario: Tienda deshabilitada
- GIVEN `store_enabled=false`
- WHEN se ejecuta con service_role
- THEN se rechaza sin crear nada

### Requirement: [WAG-04] Validación de teléfono y datos

La RPC MUST normalizar el teléfono en SQL a `503XXXXXXXX` y MUST rechazar teléfonos que no sean SV de 8 dígitos, nombre o dirección vacíos, y longitudes excesivas. MUST aplicar las mismas validaciones de ítems que `store_create_order` (vacío, cantidad inválida/sobre máximo, demasiados ítems, duplicados, otro tenant, inactivos).

#### Scenario: Teléfono sin prefijo
- GIVEN "77772397"
- WHEN se crea el pedido
- THEN el cliente invitado queda con `50377772397`

#### Scenario: Teléfono inválido
- GIVEN "12345"
- WHEN se llama
- THEN error y sin pedido ni cliente

#### Scenario: Carrito vacío o cantidad inválida
- GIVEN `items=[]` o cantidad 0, -1, 1.5
- WHEN se llama
- THEN error y sin pedido

#### Scenario: Producto de otro tenant
- GIVEN un `product_id` ajeno
- WHEN se llama
- THEN error y sin pedido

### Requirement: [WAG-05] Topes de abuso

La RPC MUST rechazar un 4.º `Pending` para el mismo teléfono normalizado (3 máximo), protegido con advisory lock contra concurrencia. MUST aplicar un techo de pedidos `Pending` de invitados por tenant; excedido MUST rechazar con mensaje genérico.

#### Scenario: Tope por teléfono
- GIVEN un teléfono con 3 `Pending`
- WHEN crea otro
- THEN se rechaza y no se crea pedido

#### Scenario: Formatos distintos, mismo teléfono
- GIVEN "7777-2397" y "+50377772397"
- WHEN ambos crean pedidos
- THEN cuentan juntos para el tope

#### Scenario: Concurrencia
- GIVEN dos creaciones simultáneas con 2 `Pending` previos
- WHEN ambas ejecutan
- THEN solo una tiene éxito

#### Scenario: Techo por tenant
- GIVEN el tenant en su techo de `Pending` de invitados
- WHEN llega otro invitado
- THEN se rechaza con mensaje genérico

#### Scenario: Liberación
- GIVEN un teléfono en el tope
- WHEN el staff rechaza o aprueba un `Pending`
- THEN el teléfono puede volver a crear pedidos

### Requirement: [WAG-06] Precio de servidor, FIFO y stock genérico

La RPC MUST recalcular precios desde `products.price` ignorando los del cliente, repartir por lotes FIFO igual que `store_create_order` (lógica interna compartida) y MUST NOT descontar stock en `Pending`. Si el stock total es insuficiente MUST rechazar TODO el pedido sin consumir número `PED-`, con mensaje genérico sin cantidades. Una autoverificación MUST demostrar que ambas RPC dan el mismo resultado para el mismo carrito.

#### Scenario: Precio manipulado
- GIVEN payload con `price: 0.01` para un producto de 10.00
- WHEN se crea
- THEN ítem y total usan 10.00

#### Scenario: Reparto FIFO
- GIVEN lotes con stock 3 y 4 y pedido de 5
- WHEN se crea
- THEN 2 ítems: 3 en el más antiguo y 2 en el siguiente

#### Scenario: Stock insuficiente genérico
- GIVEN stock total 17 y pedido de 18
- WHEN se llama
- THEN rechazo con mensaje genérico, sin la cifra de stock, sin orden y sin consumir `PED-`

#### Scenario: Sin descuento
- GIVEN stock 10 y pedido de 3
- WHEN se crea
- THEN el stock sigue en 10

#### Scenario: Equivalencia entre RPCs
- GIVEN el mismo carrito
- WHEN se crea por invitado y por cuenta
- THEN ítems, lotes, precios y total coinciden

### Requirement: [WAG-07] Cliente invitado: reutilización segura

La RPC MUST crear o reutilizar un cliente invitado por `(tenant, teléfono normalizado)` con `auth_user_id IS NULL` y `source='whatsapp'`. MUST NOT modificar jamás un cliente con cuenta (`auth_user_id` no nulo) ni uno interno; si el teléfono pertenece a uno de ellos MUST usar un invitado aparte. Al reutilizar un invitado, MUST NOT sobrescribir silenciosamente datos con los de otra persona sin conservar el historial del pedido (nombre y dirección del pedido se muestran en la bandeja).

#### Scenario: Primer pedido
- GIVEN un teléfono nuevo
- WHEN se crea el pedido
- THEN se crea un cliente invitado con `source='whatsapp'` y `auth_user_id` NULL

#### Scenario: Reutilización
- GIVEN un invitado existente con ese teléfono
- WHEN hace otro pedido
- THEN se reutiliza el mismo cliente invitado (sin duplicar)

#### Scenario: Teléfono de cliente con cuenta
- GIVEN un cliente con cuenta con ese teléfono
- WHEN un anónimo pide con ese teléfono
- THEN el cliente con cuenta no cambia en ningún campo y el pedido va a un invitado aparte

#### Scenario: Teléfono de cliente interno
- GIVEN un cliente interno (sin cuenta, `source` distinto de whatsapp) con ese teléfono
- WHEN un anónimo pide con ese teléfono
- THEN el cliente interno no cambia y el pedido va a un invitado aparte

#### Scenario: Aislamiento de tenant
- GIVEN invitados de otro tenant con el mismo teléfono
- WHEN se crea el pedido
- THEN no se reutilizan entre tenants

### Requirement: [WAG-08] Estado, canal y notificaciones

El pedido MUST crearse con `status='Pending'`, `origin='web'`, `channel='whatsapp'`, `seller_id=NULL` y numeración `PED-` compartida. MUST disparar la notificación `pedido_web` existente.

#### Scenario: Pedido creado
- GIVEN un pedido válido de invitado
- WHEN se crea
- THEN existe con Pending, origin web, channel whatsapp, seller NULL y `PED-` consecutivo

#### Scenario: Notificación
- GIVEN usuarios con permiso de Pedidos
- WHEN se crea el pedido de invitado
- THEN reciben `pedido_web` como en pedidos de cuenta

#### Scenario: Guards existentes
- GIVEN un INSERT directo de un `Pending` web desde rol API
- WHEN se ejecuta
- THEN el guard existente lo rechaza (solo DEFINER puede crear)
