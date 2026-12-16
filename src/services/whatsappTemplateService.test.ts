import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('./authService', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import {
    WhatsappTemplateError,
    listWhatsappTemplates,
    upsertWhatsappTemplate,
} from './whatsappTemplateService';

const row = {
    id: 'tpl-1', event_type: 'order_status', template_name: 'estado_pedido', language_code: 'es', category: 'utility',
    param_keys: ['business_name', 'order_number', 'status_label'], enabled: true, updated_at: '2026-12-29T10:00:00Z',
};

describe('whatsappTemplateService', () => {
    beforeEach(() => rpc.mockReset());

    it('listWhatsappTemplates llama list_whatsapp_templates y normaliza las filas', async () => {
        rpc.mockResolvedValue({ data: [row, { junk: true }], error: null });
        const r = await listWhatsappTemplates();
        expect(rpc).toHaveBeenCalledWith('list_whatsapp_templates');
        expect(r).toEqual([{
            id: 'tpl-1', eventType: 'order_status', templateName: 'estado_pedido', languageCode: 'es', category: 'utility',
            paramKeys: ['business_name', 'order_number', 'status_label'], enabled: true,
        }]);
    });

    it('lista vacia / data null -> []', async () => {
        rpc.mockResolvedValue({ data: null, error: null });
        expect(await listWhatsappTemplates()).toEqual([]);
    });

    it('upsertWhatsappTemplate envia los p_* y devuelve la fila normalizada', async () => {
        rpc.mockResolvedValue({ data: row, error: null });
        const r = await upsertWhatsappTemplate({
            eventType: 'order_status', name: ' estado_pedido ', language: 'es', paramKeys: ['order_number'], enabled: true,
        });
        expect(rpc).toHaveBeenCalledWith('upsert_whatsapp_template', {
            p_event_type: 'order_status', p_name: 'estado_pedido', p_language: 'es', p_param_keys: ['order_number'], p_enabled: true,
        });
        expect(r.eventType).toBe('order_status');
        expect(r.enabled).toBe(true);
    });

    it.each([
        ['42501', 'settings.whatsappTemplates.errors.adminOnly'],
        ['23514', 'settings.whatsappTemplates.errors.invalid'],
        ['22023', 'settings.whatsappTemplates.errors.invalid'],
        ['XX000', 'settings.whatsappTemplates.errors.generic'],
    ])('error %s -> %s sin exponer el mensaje de la BD', async (code, key) => {
        rpc.mockResolvedValue({ data: null, error: { code, message: 'detalle interno 50370000000' } });
        const err = await upsertWhatsappTemplate({
            eventType: 'order_status', name: 'x', language: 'es', paramKeys: ['order_number'], enabled: false,
        }).catch((e) => e);
        expect(err).toBeInstanceOf(WhatsappTemplateError);
        expect(err.i18nKey).toBe(key);
        expect(String(err.message)).not.toContain('50370000000');
    });

    it('list: error 42501 -> adminOnly', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
        const denied = await listWhatsappTemplates().catch((e) => e);
        expect(denied).toBeInstanceOf(WhatsappTemplateError);
        expect(denied.i18nKey).toBe('settings.whatsappTemplates.errors.adminOnly');
    });

});
