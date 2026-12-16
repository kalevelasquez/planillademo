import { describe, expect, it } from 'vitest';
import { WHATSAPP_TEMPLATE_EVENTS, WHATSAPP_TEMPLATE_NAME_RE } from './whatsappTemplateEvents';
import { TEMPLATE_EVENTS } from '../../supabase/functions/_shared/whatsappTemplates';

describe('WHATSAPP_TEMPLATE_EVENTS', () => {
    it('es identico al TEMPLATE_EVENTS de las edge functions (mismo orden)', () => {
        expect(WHATSAPP_TEMPLATE_EVENTS).toEqual(TEMPLATE_EVENTS);
    });
    it('el patron de nombre replica el CHECK de BD', () => {
        expect(WHATSAPP_TEMPLATE_NAME_RE.test('estado_pedido')).toBe(true);
        expect(WHATSAPP_TEMPLATE_NAME_RE.test('Estado Pedido')).toBe(false);
        expect(WHATSAPP_TEMPLATE_NAME_RE.test('')).toBe(false);
    });
});
