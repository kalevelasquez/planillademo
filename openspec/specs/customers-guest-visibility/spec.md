# Customers Guest Visibility Specification (Batch E)

## Purpose

Que los clientes invitados de WhatsApp no ensucien el módulo Clientes pero sigan siendo encontrables por el staff.

## Requirements

### Requirement: [CGV-01] Ocultos por defecto con filtro

El módulo Clientes MUST ocultar por defecto los clientes con `source='whatsapp'`, mediante un filtro "Ocultar invitados" activo al abrir. El admin MUST poder desactivarlo para verlos.

#### Scenario: Default
- GIVEN invitados e internos existentes
- WHEN el staff abre Clientes
- THEN el filtro "Ocultar invitados" está activo y solo ve clientes no invitados

#### Scenario: Desactivar filtro
- GIVEN el filtro activo
- WHEN lo desactiva
- THEN ve también los invitados

#### Scenario: Búsqueda
- GIVEN el filtro activo
- WHEN busca por el nombre de un invitado
- THEN no aparece hasta desactivar el filtro

### Requirement: [CGV-02] Badge

Un cliente invitado visible MUST mostrar el badge "Invitado (WhatsApp)". Los demás MUST NOT mostrarlo.

#### Scenario: Badge presente
- GIVEN el filtro desactivado
- WHEN se lista un invitado
- THEN muestra "Invitado (WhatsApp)"

#### Scenario: Sin badge
- GIVEN un cliente interno o con cuenta
- WHEN se lista
- THEN no muestra el badge

### Requirement: [CGV-03] Sin impacto en otros flujos

El filtro es solo de presentación del listado de Clientes; MUST NOT cambiar permisos, RLS ni la visibilidad del cliente en la bandeja de pedidos web, que sigue mostrando nombre, teléfono y dirección del invitado. La unificación con un cliente registrado MUST ser manual del staff (sin unión automática).

#### Scenario: Bandeja muestra al invitado
- GIVEN un pedido de invitado Pending
- WHEN el staff abre la bandeja
- THEN ve nombre, teléfono y dirección aunque Clientes oculte a los invitados

#### Scenario: Sin unión automática
- GIVEN un invitado y un cliente con cuenta con el mismo teléfono
- WHEN se crean pedidos
- THEN siguen siendo clientes separados
