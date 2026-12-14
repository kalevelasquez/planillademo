# Customer Account Linking Specification

## Purpose

Vincular la cuenta de la tienda con la ficha de cliente existente (creada por staff) para que el historial sea visible, de forma segura y sin bloquear nunca la confirmación del email.

## Requirements

### Requirement: Auto-vínculo al confirmar email

El sistema MUST intentar vincular solo cuando el email pasa a confirmado (o la cuenta se crea ya confirmada), y NUNCA en el signup sin confirmar. MUST vincular únicamente si existe EXACTAMENTE un candidato: mismo tenant, email igual sin distinguir mayúsculas ni espacios extremos, `auth_user_id` NULL, no soft-deleted, no invitado WhatsApp. MUST NOT vincular por teléfono. La cuenta MUST NOT ser personal interno (staff).

#### Scenario: Un candidato
- GIVEN un cliente de staff con email "Ana@X.com" sin cuenta y una cuenta de tienda que confirma "ana@x.com"
- WHEN se confirma el email
- THEN el cliente de staff queda con `auth_user_id` de esa cuenta

#### Scenario: Email sin confirmar no reclama historial
- GIVEN alguien se registra con el email de un cliente existente y no lo confirma
- WHEN consulta sus pedidos
- THEN no ve ningún pedido del cliente existente

#### Scenario: Candidatos ambiguos
- GIVEN dos clientes elegibles con el mismo email
- WHEN se confirma el email
- THEN no se vincula ninguno

#### Scenario: Sin candidato
- GIVEN ningún cliente con ese email
- WHEN se confirma
- THEN no se vincula y la confirmación sigue exitosa

#### Scenario: Invitado WhatsApp
- GIVEN una fila `source='whatsapp'` con el mismo email
- WHEN se confirma el email
- THEN esa fila nunca se vincula automáticamente

#### Scenario: Aislamiento entre tenants
- GIVEN un cliente con el email en otro tenant
- WHEN se confirma la cuenta del tenant de la tienda
- THEN no se vincula el de otro tenant

#### Scenario: Cuenta de staff
- GIVEN un usuario con perfil interno cuyo email coincide
- WHEN confirma su email
- THEN no se vincula

#### Scenario: Cuenta creada ya confirmada
- GIVEN una cuenta creada con el email ya confirmado y un candidato único
- WHEN se crea
- THEN se vincula igual que al confirmar

### Requirement: Merge y fila auto-creada

Al vincular, los pedidos de la fila de tienda auto-creada MUST moverse a la ficha existente, completando solo contactos vacíos, y la fila auto-creada MUST quedar soft-deleted sin `auth_user_id`. El merge MUST registrar la fila origen (`merged_into`) para poder restaurar. La operación MUST ser atómica.

#### Scenario: Merge con pedidos
- GIVEN una fila auto-creada con 1 pedido y un candidato único
- WHEN se vincula
- THEN el pedido pertenece a la ficha existente y la fila auto-creada está soft-deleted con su referencia

#### Scenario: Datos existentes preservados
- GIVEN la ficha existente con teléfono y la auto-creada con otro teléfono
- WHEN se vincula
- THEN el teléfono de la ficha existente se conserva

### Requirement: Nunca bloquear la confirmación

Cualquier fallo en el vínculo MUST registrarse como WARNING y MUST NOT impedir la confirmación del email.

#### Scenario: Error interno
- GIVEN un fallo forzado dentro del vínculo
- WHEN el usuario confirma su email
- THEN la confirmación se completa y no se vincula

### Requirement: Backfill

La migración MUST vincular las cuentas ya confirmadas aplicando las mismas reglas, sin vincular ambiguas ni inelegibles, y MUST ser idempotente.

#### Scenario: Cuenta confirmada previa
- GIVEN una cuenta ya confirmada y un candidato único
- WHEN corre la migración
- THEN queda vinculada; correrla de nuevo no cambia nada

### Requirement: Email en el formulario de clientes

El formulario admin de clientes MUST tener campo Email opcional, validado y normalizado a minúsculas, persistido en `customers.email`.

#### Scenario: Guardar email
- GIVEN el admin captura " Ana@X.com "
- WHEN guarda
- THEN se almacena "ana@x.com"

#### Scenario: Email inválido
- GIVEN "no-es-email"
- WHEN guarda
- THEN se rechaza con mensaje i18n

### Requirement: Vínculo y desvínculo manual

`admin_link_customer_to_store_account` y `admin_unlink_customer_store_account` MUST ser ejecutables solo por admin y supervisor del tenant. El vínculo MUST exigir cliente del tenant, no invitado WhatsApp, `auth_user_id` NULL, y cuenta destino con email confirmado, no staff y del mismo tenant. La UI MUST mostrar un modal de confirmación indicando lo que quedará visible (cantidad de pedidos) y un badge "Vinculado" cuando exista vínculo. Desvincular MUST dejar `auth_user_id` NULL. Textos en es y en.

#### Scenario: Admin vincula
- GIVEN un admin y una cuenta confirmada del tenant
- WHEN confirma el modal
- THEN el cliente queda vinculado y muestra "Vinculado"

#### Scenario: Vendedor no puede
- GIVEN un usuario con rol vendedor
- WHEN llama el RPC de vincular o desvincular
- THEN error de autorización y sin cambios

#### Scenario: Cuenta sin confirmar
- GIVEN una cuenta destino con email sin confirmar
- WHEN el admin intenta vincular
- THEN error y sin cambios

#### Scenario: Cliente de otro tenant
- GIVEN un cliente de otro tenant
- WHEN se llama el RPC
- THEN error y sin cambios

#### Scenario: Invitado WhatsApp
- GIVEN una fila `source='whatsapp'`
- WHEN se intenta vincular
- THEN error y sin cambios

#### Scenario: Desvincular
- GIVEN un cliente vinculado
- WHEN supervisor desvincula
- THEN `auth_user_id` queda NULL y el historial deja de verse en la cuenta
