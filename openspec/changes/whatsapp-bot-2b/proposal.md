# Proposal: whatsapp-bot-2b — pedidos por chat

## Intent
Que el cliente pueda armar y confirmar un pedido conversando con el bot, sin pasar por la tienda. También se suman una dirección de entrega por pedido y un modelo de consentimiento con dos preguntas al final del pedido. Las reglas salen de los escenarios aprobados (engram `sdd/whatsapp-bot-2b/decisions*`).

## Scope
### In
- **E1. Número nuevo**:
  - Búsqueda difusa → 5 opciones numeradas con precio aproximado → cantidad (unidad del catálogo) → stock (con alternativas de la misma fruta) → "¿algo más?".
  - Resumen con CONFIRMAR / REINICIAR / SALIR → nombre y dirección → CONFIRMAR.
  - Se crean el cliente (con el teléfono de WA) y el pedido `Pending`, `origin='web'`, `channel='whatsapp'`, `seller_id NULL`.
- **E2. Cliente conocido (exactamente 1 cliente)**: lo saluda por nombre y no le pide el nombre. Confirma la dirección: 1 = la guardada, 2 = otra (solo para ese pedido).
- **E3. "Pedido: N" desde la tienda**:
  - 3a: pedido recibido.
  - 3b: no encontrado o ajeno → sigue como E1/E2.
  - 3c: sin número → sigue como E1/E2.
- **`orders.delivery_address`** (nullable). Se muestra la del pedido; si no tiene, la del cliente.
- **Consentimiento al final del pedido, en dos preguntas**:
  - (a) Avisos: SI = todos; NO = nivel **mínimo**.
  - (b) Recordatorios: SI = opt-in de marketing; NO = nunca.
  - Se pregunta solo si nunca se respondió. Excepción: a quien está en nivel mínimo se le repite (a) al final de cada pedido.
  - El staff puede pasarlo a "todos" desde el perfil (UI de 2a).
- **Matriz de avisos (4a)**:

  | Consentimiento | Avisos |
  |---|---|
  | SI | Aprobado, En preparación, Entregado y Cancelado |
  | Mínimo | En preparación y Cancelado |
  | Sin registro de consentimiento | Igual que Mínimo (decisión del usuario, 2026-12-16) |
  | BAJA | Ninguno |

- **Unidad de venta por producto (decisión del usuario, 2026-12-16)**:
  - Lista cerrada: caja, bolsa, unidad, libra, saco, docena.
  - Unidad por defecto del tenant en **Configuración** (solo admin; por defecto `unidad`).
  - Override por producto en el formulario de producto del inventario: al crear viene preseleccionada la unidad por defecto; guardar la por defecto almacena NULL.
  - Al editar la unidad de un producto se aplica a todos los lotes del mismo producto (tenant, nombre, calibre, calidad).
  - El bot usa la unidad efectiva al pedir la cantidad y en el resumen.

### Out
- Nuevos estados de pedido: 2b no agrega ninguno.
- **2c, recordatorios (4b)**:
  - Se envían N días después de la última entrega (7 por defecto, configurable), 1 por pedido.
  - Horario: lunes a sábado, de 09 a 18 hora SV.
  - Solo si el cliente no tiene un pedido abierto.
  - Si el cliente responde, arranca E2.
- Imágenes, listas y botones interactivos, LLM/NLU, bandeja humana.

## Capabilities
### New
- `whatsapp-chat-ordering`: máquina de estados del pedido por chat (E1–E3), palabras clave y expiración.
- `order-delivery-address`: dirección por pedido y regla de visualización.
- `product-sale-unit`: lista cerrada de unidades, unidad por defecto del tenant (Configuración) y override por producto (formulario de inventario).

### Modified
- `whatsapp-consent` (2a): nivel utility "mínimo" (y "sin registro" = mínimo), nuevo momento de la pregunta y repregunta en nivel mínimo.
- `whatsapp-inbound-dispatch` (2a): SI solo vale en el estado de pregunta; SALIR sale del flujo; CANCELAR sigue siendo baja.
- `whatsapp-order-notifications` (2a): aplica la matriz 4a.
- `admin-dispatch-board`, `admin-orders-list`: muestran la dirección efectiva.

## Approach
- **Bot**:
  - Máquina de estados pura en `_shared/` (dependencias inyectadas, como 2a), guardada en `whatsapp_conversations.state`.
  - Los flujos abandonados se descartan en silencio a las 24 h. Las respuestas van como texto libre (dentro de la ventana de 24 h).
  - El pedido se crea con `store_place_order_internal(..., 'whatsapp')` a través de una RPC para `service_role` que revalida el stock.
  - Se quita el prompt que 2a manda en el primer mensaje.
- **DB** (una migración aditiva):
  - Columna `delivery_address`.
  - Unidad de venta: `tenants.default_sale_unit`, `products.sale_unit` (NULL = default del tenant), RPCs admin `get_/set_tenant_sale_unit`.
  - Nivel de consentimiento "mínimo": el design decide cómo se guarda, sin romper el ledger append-only.
  - Filtro de avisos por nivel.
- **UI**: Pedidos, Despacho y el perfil del cliente muestran la dirección efectiva y el nivel de consentimiento (i18n es/en). **Configuración** suma la sección "Unidad de venta por defecto" (admin) y el formulario de producto del inventario suma el selector de unidad (con edición para todos los lotes del producto).
- **Sender**: el filtro de consentimiento aplica la matriz por evento, tanto al encolar como al enviar.

## Hallazgo (3a)
- `store_create_guest_order` reutiliza o crea el cliente por `normalize_sv_phone(phone)` (con `source='whatsapp'`), así que 3a encuentra a los invitados.
- Para que coincida hay que normalizar el `wa_id` (503…).
- Si el invitado cargó otro teléfono, cae en 3b.

## Affected Areas
| Área | Impacto |
|---|---|
| `supabase/migrations/<nueva>_whatsapp_bot_2b.sql` | New |
| `supabase/functions/_shared/whatsappBot.ts`, `whatsappKeywords.ts`, `whatsappSender.ts`, `whatsappOutbox.ts` | Modified |
| `supabase/functions/_shared/whatsappOrderFlow*.ts` | New |
| `src/services/orderService.ts`, Pedidos, Despacho, perfil del cliente, `public/locales/{es,en}` | Modified |
| `src/ui/features/settings/` (SettingsView + SaleUnitSection), `AddProductModal.tsx`, `productService.ts`, `src/services/tenantSaleUnitService.ts`, `src/config/saleUnits.ts` | Modified / New |
| `supabase/runbooks/whatsapp-bot.md` | Modified |

## Risks
| Riesgo | Prob. | Mitigación |
|---|---|---|
| La migración falla en prod (en 2a falló 4 veces) | Media | **Obligatorio**: `supabase start` + `supabase db reset` sobre un Postgres local antes de mergear a main (el push aplica a PROD) |
| El nivel "mínimo" queda mal mapeado en el trigger o el sender (avisos de más o de menos) | Media | Tests de la matriz por nivel en el encolado y en el sender; el código de 2a debe tratar el valor nuevo de forma segura |
| La búsqueda difusa elige el producto equivocado | Media | 5 opciones numeradas + resumen con CONFIRMAR |
| Sobreventa entre el resumen y la confirmación | Media | Revalidar el stock en la RPC al confirmar |

## Rollback
- **Edge**: redeploy del `whatsapp-webhook` de 2a; el bot vuelve a manejar solo consentimientos.
- **DB**: la migración es aditiva; `delivery_address` y el nivel "mínimo" quedan inertes. El design debe garantizar que, ante un rollback, el valor "mínimo" no habilite avisos de forma indebida.

## Success Criteria
- [ ] E1, E2 y E3a/b/c terminan en un pedido `Pending` correcto (o en el aviso de recibido), con tests de la máquina de estados.
- [ ] La matriz 4a se cumple para cada nivel (tests de encolado y sender).
- [ ] Al cliente en nivel mínimo se le repite (a) al final del siguiente pedido, y el staff puede pasarlo a "todos".
- [ ] La migración pasa en local antes del push.

## Open Questions
- No quedan dudas de alcance. Cómo se guarda el nivel "mínimo" se resuelve en el design.
