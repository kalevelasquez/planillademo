// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { buildDedupeKey, enqueueOutbound, WhatsAppOutboxError } from './whatsappOutbox.ts';

const TENANT = '11111111-1111-4111-8111-111111111111';
const ORDER = '22222222-2222-4222-8222-222222222222';

describe('buildDedupeKey', () => {
    it('es determinista y legible', () => {
        expect(buildDedupeKey('order_status', [ORDER, 'shipped'])).toBe(`order_status:${ORDER}:shipped`);
        expect(buildDedupeKey('order_status', [ORDER, 'shipped'])).toBe(buildDedupeKey('order_status', [ORDER, 'shipped']));
    });

    it('partes distintas -> claves distintas', () => {
        expect(buildDedupeKey('order_status', [ORDER, 'shipped'])).not.toBe(buildDedupeKey('order_status', [ORDER, 'delivered']));
        expect(buildDedupeKey('a_b', ['x'])).not.toBe(buildDedupeKey('a_c', ['x']));
    });

    it('normaliza caracteres raros (minusculas, sin espacios ni separador)', () => {
        const k = buildDedupeKey('order_status', ['Hola Mundo:1']);
        expect(k).toBe('order_status:hola-mundo-1');
    });

    it('no colisiona partes que difieren solo por el separador', () => {
        expect(buildDedupeKey('evt_x', ['a:b', 'c'])).not.toBe(buildDedupeKey('evt_x', ['a', 'b:c']));
    });

    it('rechaza partes con forma de telefono (PII)', () => {
        expect(() => buildDedupeKey('order_status', ['50370000000'])).toThrow(/phone/i);
        expect(() => buildDedupeKey('order_status', ['+50370000000'])).toThrow(/phone/i);
    });

    it('nunca supera 200 caracteres y sigue siendo determinista y unico', () => {
        const long = 'x'.repeat(500);
        const a = buildDedupeKey('order_status', [long, '1']);
        const b = buildDedupeKey('order_status', [long, '2']);
        expect(a.length).toBeLessThanOrEqual(200);
        expect(b.length).toBeLessThanOrEqual(200);
        expect(a).not.toBe(b);
        expect(a).toBe(buildDedupeKey('order_status', [long, '1']));
    });

    it('valida event_type (mismo patron que el CHECK SQL)', () => {
        expect(() => buildDedupeKey('Bad Type', ['x'])).toThrow(/event_type/);
        expect(() => buildDedupeKey('ab', ['x'])).toThrow(/event_type/);
    });
});

describe('enqueueOutbound', () => {
    const base = { tenantId: TENANT, eventType: 'order_status', dedupeKey: 'order_status:k', toWaId: '50370000000', kind: 'text' as const, payload: { body: 'hola' } };

    it('llama a whatsapp_enqueue_outbound con los parametros p_* y devuelve el resultado', async () => {
        const rpc = vi.fn(async () => ({ data: { enqueued: true, id: 'row-1', reason: null }, error: null }));
        const r = await enqueueOutbound({ rpc }, { ...base, orderId: ORDER });
        expect(r).toEqual({ enqueued: true, id: 'row-1', reason: null });
        expect(rpc).toHaveBeenCalledWith('whatsapp_enqueue_outbound', {
            p_tenant_id: TENANT, p_event_type: 'order_status', p_dedupe_key: 'order_status:k',
            p_to_wa_id: '50370000000', p_kind: 'text', p_payload: { body: 'hola' }, p_order_id: ORDER, p_to_user_id: null,
            p_customer_id: null, p_category: 'service',
        });
    });

    it('pasa customerId y category como p_customer_id / p_category', async () => {
        const rpc = vi.fn(async () => ({ data: { enqueued: true, id: 'r', reason: null }, error: null }));
        await enqueueOutbound({ rpc }, { ...base, customerId: 'cust-1', category: 'marketing' });
        const args = (rpc.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
        expect(args.p_customer_id).toBe('cust-1');
        expect(args.p_category).toBe('marketing');
    });

    it('no_consent se propaga sin lanzar', async () => {
        const rpc = async () => ({ data: { enqueued: false, id: null, reason: 'no_consent' }, error: null });
        const r = await enqueueOutbound({ rpc }, { ...base, category: 'marketing' });
        expect(r).toEqual({ enqueued: false, id: null, reason: 'no_consent' });
    });

    it('BSUID sin telefono: p_to_wa_id null y p_to_user_id lleno', async () => {
        const rpc = vi.fn(async () => ({ data: { enqueued: true, id: 'r', reason: null }, error: null }));
        await enqueueOutbound({ rpc }, { ...base, toWaId: null, toUserId: 'CO.123' });
        const args = (rpc.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
        expect(args.p_to_wa_id).toBeNull();
        expect(args.p_to_user_id).toBe('CO.123');
        expect(args.p_order_id).toBeNull();
    });

    it.each(['disabled', 'no_account', 'duplicate'])('reason %s se propaga sin lanzar', async (reason) => {
        const rpc = async () => ({ data: { enqueued: false, id: reason === 'duplicate' ? 'row-1' : null, reason }, error: null });
        const r = await enqueueOutbound({ rpc }, base);
        expect(r.enqueued).toBe(false);
        expect(r.reason).toBe(reason);
    });

    it('error de rpc -> WhatsAppOutboxError tipado con sqlstate, sin el mensaje crudo', async () => {
        const rpc = async () => ({ data: null, error: { code: '22023', message: 'order_not_in_tenant 50370000000' } });
        const err = await enqueueOutbound({ rpc }, base).catch((e) => e);
        expect(err).toBeInstanceOf(WhatsAppOutboxError);
        expect(err.sqlstate).toBe('22023');
        expect(String(err.message)).not.toContain('50370000000');
    });

    it('respuesta de forma inesperada -> WhatsAppOutboxError', async () => {
        const rpc = async () => ({ data: 'raro', error: null });
        await expect(enqueueOutbound({ rpc }, base)).rejects.toBeInstanceOf(WhatsAppOutboxError);
    });
});
