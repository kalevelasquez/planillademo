import { describe, expect, it } from 'vitest';
import { TEMPLATE_EVENTS, buildTemplatePayload } from './whatsappTemplates.ts';

const cfg = { name: 'estado_pedido', language: 'es', param_keys: ['business_name', 'order_number', 'status_label'] };

describe('TEMPLATE_EVENTS', () => {
    it('declara las variables permitidas por evento', () => {
        expect(TEMPLATE_EVENTS.order_status).toEqual(['business_name', 'order_number', 'status_label']);
        expect(TEMPLATE_EVENTS.repurchase_reminder).toEqual(['customer_name', 'business_name']);
    });
});

describe('buildTemplatePayload', () => {
    it('arma components body con parametros en el orden de param_keys', () => {
        const r = buildTemplatePayload(
            { ...cfg, param_keys: ['status_label', 'business_name', 'order_number'] },
            { business_name: 'Tienda', order_number: 'PED-1', status_label: 'Aprobado' },
        );
        expect(r).toEqual({
            ok: true,
            payload: {
                name: 'estado_pedido',
                language: { code: 'es' },
                components: [{
                    type: 'body',
                    parameters: [
                        { type: 'text', text: 'Aprobado' },
                        { type: 'text', text: 'Tienda' },
                        { type: 'text', text: 'PED-1' },
                    ],
                }],
            },
        });
    });
    it('convierte numeros a texto', () => {
        const r = buildTemplatePayload({ ...cfg, param_keys: ['order_number'] }, { order_number: 42 });
        expect(r.ok && JSON.stringify(r.payload)).toContain('"text":"42"');
    });
    it('reporta las claves faltantes (ausentes, null o vacias)', () => {
        const r = buildTemplatePayload(cfg, { business_name: 'T', order_number: null, status_label: '  ' });
        expect(r).toEqual({ ok: false, missing: ['order_number', 'status_label'] });
    });
    it('vars no objeto -> todas faltan', () => {
        expect(buildTemplatePayload(cfg, null as unknown as Record<string, unknown>)).toEqual({
            ok: false,
            missing: ['business_name', 'order_number', 'status_label'],
        });
    });
});
