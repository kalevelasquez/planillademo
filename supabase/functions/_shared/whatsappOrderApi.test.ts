import { describe, expect, it, vi } from 'vitest';
import { OrderApiError, createOrderApi } from './whatsappOrderApi.ts';

type Reply = { data: unknown; error: { code?: string; message?: string } | null };
const TENANT = 't1';

function api(reply: Reply | ((fn: string, args: Record<string, unknown>) => Reply)) {
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => (typeof reply === 'function' ? reply(fn, args) : reply));
    return { api: createOrderApi({ rpc }), rpc };
}

describe('searchProducts / alternatives', () => {
    it('llama whatsapp_bot_search_products con p_limit 5 y mapea filas (numeric/bigint llegan como string)', async () => {
        const { api: a, rpc } = api({
            data: [{ product_key: 'k1', name: 'Aguacate', caliber: '4', quality: 'Premium', sale_unit: 'caja', price: '12.50', available: '7' }],
            error: null,
        });
        const out = await a.searchProducts(TENANT, 'aguacate');
        expect(rpc).toHaveBeenCalledWith('whatsapp_bot_search_products', { p_tenant_id: TENANT, p_query: 'aguacate', p_limit: 5 });
        expect(out).toEqual([{ product_key: 'k1', name: 'Aguacate', caliber: '4', quality: 'Premium', sale_unit: 'caja', price: 12.5, available: 7 }]);
    });
    it('unidad vacia/desconocida se normaliza a "unidad"', async () => {
        const { api: a } = api({ data: [{ product_key: 'k', name: 'X', caliber: null, quality: null, sale_unit: null, price: 1, available: 1 }], error: null });
        expect((await a.searchProducts(TENANT, 'x'))[0].sale_unit).toBe('unidad');
    });
    it('alternatives usa p_product_key y limite 4', async () => {
        const { api: a, rpc } = api({ data: [], error: null });
        await a.alternatives(TENANT, 'k1');
        expect(rpc).toHaveBeenCalledWith('whatsapp_bot_alternatives', { p_tenant_id: TENANT, p_product_key: 'k1', p_limit: 4 });
    });
    it('data no-array -> lista vacia; error -> OrderApiError other', async () => {
        expect(await api({ data: null, error: null }).api.searchProducts(TENANT, 'x')).toEqual([]);
        await expect(api({ data: null, error: { code: 'XX000', message: 'boom' } }).api.searchProducts(TENANT, 'x')).rejects.toMatchObject({
            name: 'OrderApiError', code: 'other', sqlstate: 'XX000',
        });
    });
});

describe('placeOrder', () => {
    const args = {
        tenantId: TENANT, conversationId: 'conv', flowId: 'fid', name: 'Juan', address: 'Col X 1',
        items: [{ product_key: 'k1', quantity: 2, name: 'A', caliber: null, quality: null, sale_unit: 'caja', price: 1 }],
    };
    it('envia solo product_key+quantity y mapea el jsonb', async () => {
        const { api: a, rpc } = api({ data: { result: 'created', order_id: 'o1', order_number: 123, total: '25.5', customer_id: 'c1' }, error: null });
        const r = await a.placeOrder(args);
        expect(rpc).toHaveBeenCalledWith('whatsapp_bot_place_order', {
            p_tenant_id: TENANT, p_conversation_id: 'conv', p_flow_id: 'fid',
            p_items: [{ product_key: 'k1', quantity: 2 }], p_name: 'Juan', p_delivery_address: 'Col X 1',
        });
        expect(r).toEqual({ result: 'created', order_id: 'o1', order_number: '123', total: 25.5, customer_id: 'c1' });
    });
    it('getContext: estado del cliente por defecto es "activo" (como el SQL)', async () => {
        const { api: a } = api({ data: { customer: { id: 'c1', name: 'Ana', address: null }, wa_id: '503' }, error: null });
        expect((await a.getContext(TENANT, 'conv')).customer?.status).toBe('activo');
    });
    it.each(['SW001', 'SG002', 'SG003', 'SG004', 'SG005', 'SW008'])('SQLSTATE %s -> OrderApiError tipado', async (code) => {
        const { api: a } = api({ data: null, error: { code, message: 'x' } });
        await expect(a.placeOrder(args)).rejects.toMatchObject({ name: 'OrderApiError', code });
    });
    it('SW001 con product_key en el mensaje: itemName = nombre de la linea', async () => {
        const { api: a } = api({ data: null, error: { code: 'SW001', message: 'insufficient stock for product k1' } });
        await expect(a.placeOrder(args)).rejects.toMatchObject({ code: 'SW001', itemName: 'A' });
    });
    it('otro SQLSTATE -> code other; forma inesperada -> other', async () => {
        await expect(api({ data: null, error: { code: '42501' } }).api.placeOrder(args)).rejects.toMatchObject({ code: 'other', sqlstate: '42501' });
        await expect(api({ data: { nope: 1 }, error: null }).api.placeOrder(args)).rejects.toBeInstanceOf(OrderApiError);
    });
    it('el error no filtra el mensaje crudo', async () => {
        const { api: a } = api({ data: null, error: { code: 'XX000', message: 'detalle con 50370000000' } });
        const e = await a.placeOrder(args).catch((x: Error) => x);
        expect((e as Error).message).not.toContain('50370000000');
    });
});

describe('findStoreOrder / getContext / getState / saveFlow', () => {
    it('findStoreOrder: found true/false', async () => {
        const { api: a, rpc } = api({ data: { found: true, order_number: 55 }, error: null });
        expect(await a.findStoreOrder(TENANT, 'conv', '55')).toEqual({ found: true, orderNumber: '55' });
        expect(rpc).toHaveBeenCalledWith('whatsapp_bot_find_store_order', { p_tenant_id: TENANT, p_conversation_id: 'conv', p_order_number: '55' });
        expect(await api({ data: { found: false }, error: null }).api.findStoreOrder(TENANT, 'conv', '9')).toEqual({ found: false });
    });
    it('getContext devuelve BotContext con defaults seguros (utility/marketing NULL)', async () => {
        const { api: a, rpc } = api({ data: { customer: { id: 'c1', name: 'Ana', address: 'A', status: 'active' }, wa_id: '503', utility: null, marketing: 'opted_in' }, error: null });
        expect(await a.getContext(TENANT, 'conv')).toEqual({
            customer: { id: 'c1', name: 'Ana', address: 'A', status: 'active' }, wa_id: '503', utility: null, marketing: 'opted_in',
        });
        expect(rpc).toHaveBeenCalledWith('whatsapp_bot_context', { p_tenant_id: TENANT, p_conversation_id: 'conv' });
        expect(await api({ data: {}, error: null }).api.getContext(TENANT, 'conv')).toEqual({ customer: null, wa_id: null, utility: null, marketing: null });
    });
    it('getState lee {flow, bot_rev} (tambien anidado en state)', async () => {
        const flow = { v: 1, fid: 'f' };
        expect(await api({ data: { flow, bot_rev: 4 }, error: null }).api.getState('conv')).toEqual({ flow, rev: 4 });
        expect(await api({ data: { state: { flow, bot_rev: 2 } }, error: null }).api.getState('conv')).toEqual({ flow, rev: 2 });
        expect(await api({ data: null, error: null }).api.getState('conv')).toEqual({ flow: null, rev: 0 });
    });
    it('saveFlow: true/false y argumentos', async () => {
        const { api: a, rpc } = api({ data: true, error: null });
        expect(await a.saveFlow('conv', 3, null)).toBe(true);
        expect(rpc).toHaveBeenCalledWith('whatsapp_bot_save_flow', { p_conversation_id: 'conv', p_expected_rev: 3, p_flow: null });
        expect(await api({ data: false, error: null }).api.saveFlow('conv', 3, null)).toBe(false);
    });
});
