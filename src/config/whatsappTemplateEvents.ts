/**
 * Espejo en el front de `TEMPLATE_EVENTS` (supabase/functions/_shared/whatsappTemplates.ts): variables que cada
 * evento de WhatsApp permite en su plantilla de Meta. Un test de paridad evita que se desalineen.
 */
export const WHATSAPP_TEMPLATE_EVENTS = {
    order_status: ['business_name', 'order_number', 'status_label'],
    repurchase_reminder: ['customer_name', 'business_name'],
} as const;

export type WhatsappTemplateEvent = keyof typeof WHATSAPP_TEMPLATE_EVENTS;

export const WHATSAPP_TEMPLATE_EVENT_ORDER: readonly WhatsappTemplateEvent[] = ['order_status', 'repurchase_reminder'];

/** Idiomas de plantilla ofrecidos en la UI (el CHECK de BD acepta `xx` o `xx_XX`). */
export const WHATSAPP_TEMPLATE_LANGUAGES: readonly string[] = ['es', 'es_MX', 'en', 'en_US'];

/** Mismo patron que el CHECK `template_name ~ '^[a-z0-9_]{1,512}$'`. */
export const WHATSAPP_TEMPLATE_NAME_RE = /^[a-z0-9_]{1,512}$/;
