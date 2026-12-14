# Store Customer Accounts Specification (F2)

## Purpose

Registro, login y consulta de pedidos propios para clientes de la tienda, vinculados a `customers`.

## Requirements

### Requirement: Registro con confirmación de email

El registro MUST requerir confirmación de email. El tenant MUST resolverse en servidor. El hook de captcha MUST existir pero estar desactivado en v1.

#### Scenario: Registro exitoso
- GIVEN un visitante con email válido
- WHEN se registra en `/cuenta`
- THEN se crea el usuario pendiente de confirmación y un `customers` con `auth_user_id`

#### Scenario: Sin confirmar
- GIVEN un usuario sin confirmar email
- WHEN intenta crear un pedido
- THEN no tiene sesión válida y el RPC lo rechaza

#### Scenario: Email duplicado
- GIVEN un email ya registrado
- WHEN se registra de nuevo
- THEN no se crea un segundo `customers` y no se filtra si el email existe

### Requirement: Vínculo y privacidad en customers

`customers.auth_user_id` MUST ser único por tenant. Un cliente MUST leer solo su propio `customers` y sus propias órdenes. MUST NOT acceder a otros clientes ni a tablas admin. Un `customers` interno existente con el mismo email MUST vincularse únicamente según el spec `customer-account-linking` (nunca en el registro, solo al confirmar el email).

#### Scenario: Ver solo lo propio
- GIVEN clientes X e Y con pedidos
- WHEN X consulta `orders`
- THEN solo ve los suyos

#### Scenario: Acceso a otro cliente
- GIVEN el cliente X autenticado
- WHEN consulta `customers` de Y
- THEN 0 filas

#### Scenario: Cliente existente del admin, registro sin confirmar
- GIVEN un `customers` interno con el mismo email, sin `auth_user_id`
- WHEN alguien se registra con ese email y aún no lo confirma
- THEN se crea la fila propia de la tienda y NO se expone nada del cliente existente ni de sus pedidos

#### Scenario: Cliente existente del admin, email confirmado
- GIVEN el mismo caso y el usuario confirma el email
- WHEN se aplican las reglas de `customer-account-linking`
- THEN el cliente existente queda vinculado a la cuenta

### Requirement: Mis pedidos

`/cuenta` MUST listar los últimos 100 pedidos del cliente vinculado, incluyendo los creados por staff (origin interno), con total e identificador de pedido. Los pedidos Draft MUST NOT mostrarse. El estado MUST mapearse en servidor a 4 valores de cliente: Recibido (Pending y Approved), En preparación (In Preparation), Entregado (Delivered), Cancelado (Cancelled y Rejected). Un pedido web en Pending MUST mostrar además la sub-etiqueta "Pendiente de confirmación". Las notas internas, el vendedor y el estado interno crudo MUST NOT exponerse. Cada ítem MUST incluir su `product_key`. Las etiquetas MUST existir en es y en.

#### Scenario: Lista de pedidos web y de staff
- GIVEN un cliente vinculado con 1 pedido web y 1 pedido creado por un vendedor
- WHEN abre `/cuenta`
- THEN ve ambos pedidos, ordenados del más reciente al más antiguo

#### Scenario: Mapeo de estados
- GIVEN pedidos Pending, Approved, In Preparation, Delivered, Cancelled y Rejected
- WHEN se listan
- THEN ven Recibido, Recibido, En preparación, Entregado, Cancelado y Cancelado respectivamente

#### Scenario: Pendiente de confirmación
- GIVEN un pedido web en Pending y uno interno Approved
- WHEN se listan
- THEN solo el web Pending muestra "Recibido" + "Pendiente de confirmación"

#### Scenario: Draft oculto
- GIVEN un pedido Draft del cliente
- WHEN abre `/cuenta`
- THEN no aparece

#### Scenario: Sin datos internos
- GIVEN un pedido con notas internas y vendedor asignado
- WHEN se consulta el RPC
- THEN la respuesta no contiene notas, vendedor ni estado interno crudo

#### Scenario: Tope de 100
- GIVEN un cliente con 120 pedidos
- WHEN abre `/cuenta`
- THEN recibe los 100 más recientes

#### Scenario: Aislamiento
- GIVEN clientes X e Y en tenants distintos o iguales
- WHEN X llama `store_list_my_orders`
- THEN solo recibe pedidos de su propio `customers`

#### Scenario: Sesión requerida
- GIVEN un visitante anon
- WHEN abre `/cuenta/pedidos`
- THEN ve el login de tienda, no el admin

### Requirement: Login y logout de tienda

Login/logout MUST usar el cliente de tienda y MUST NOT afectar la sesión admin.

#### Scenario: Logout aislado
- GIVEN sesión admin y de tienda abiertas
- WHEN el cliente cierra sesión
- THEN la sesión admin permanece
