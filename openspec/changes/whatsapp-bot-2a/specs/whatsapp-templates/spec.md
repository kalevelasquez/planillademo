# Delta for whatsapp-templates (NEW capability)

## ADDED Requirements

### Requirement: Per-tenant template configuration
`whatsapp_templates` MUST hold at most one row per (tenant, event_type) with `event_type IN ('order_status','repurchase_reminder')`, `template_name ~ '^[a-z0-9_]{1,512}$'`, `language_code ~ '^[a-z]{2}(_[A-Z]{2})?$'`, `category IN ('utility','marketing')`, `param_keys text[]` (1..10, each from the event's allowlist), `enabled` default false.

#### Scenario: Invalid name
- WHEN an admin saves `Estado Pedido`
- THEN it fails with 23514 (UI shows a translated error)

### Requirement: Admin-only access
Templates MUST be read/written only through `list_whatsapp_templates()` / `upsert_whatsapp_template(...)` (DEFINER, `assert_internal_user()` + `'admin' = ANY(get_auth_roles())`). `authenticated` has no direct table grants.

#### Scenario: Non-admin
- WHEN a seller calls `upsert_whatsapp_template`
- THEN it fails and nothing changes

### Requirement: Out-of-window conversion
When the sender claims a `kind='text'` row outside the 24 h window and the tenant has an enabled template for its `event_type` whose `param_keys` all exist in `payload.vars`, it MUST send `{name, language:{code}, components:[{type:'body', parameters:[{type:'text', text: vars[k]}...]}]}` instead. Otherwise it MUST finish `template_required` (code `window_closed` or `template_params_missing`).

#### Scenario: Inside window
- GIVEN last inbound 1 h ago
- THEN the free text is sent (no template)

#### Scenario: Outside window, template enabled
- GIVEN last inbound 30 h ago and `estado_pedido` enabled with keys [business_name, order_number, status_label]
- THEN provider.send receives kind `template` with 3 body parameters in that order

#### Scenario: Outside window, no template
- THEN finish `template_required` without calling the provider

### Requirement: Settings UI
Ajustes MUST show a "Plantillas de WhatsApp" section (admins only) to edit name, language, enabled and the ordered parameter mapping per event type, with es/en strings.
