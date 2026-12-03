import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    rpc: vi.fn(),
    insert: vi.fn(),
    select: vi.fn(),
}));

vi.mock('./authService', () => {
    const insertChain = {
        select: () => ({ single: () => Promise.resolve({ data: { id: 'o-1' }, error: null }) }),
    };
    return {
        supabase: {
            rpc: mocks.rpc,
            from: () => ({
                insert: (row: unknown) => {
                    mocks.insert(row);
                    return insertChain;
                },
                update: () => ({ eq: () => Promise.resolve({ error: null }) }),
                delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
                select: (cols: string) => {
                    mocks.select(cols);
                    return {
                        eq: () => ({
                            maybeSingle: () => Promise.resolve({ data: null, error: null }),
                            eq: () => ({
                                order: () => ({ limit: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }),
                            }),
                        }),
                    };
                },
            }),
        },
    };
});

import { orderService, WebOrderError, ORDER_LIST_SELECT } from './orderService';

beforeEach(() => vi.clearAllMocks());

describe('orderService.upsertDraft (origin explicito)', () => {
    it("inserta el borrador interno con origin:'interno'", async () => {
        mocks.rpc.mockResolvedValue({ data: 'PED-20261202-0001', error: null });
        // findExistingDraft consulta user_profiles + orders: se evita pasando draftId inexistente via spy
        const spy = vi.spyOn(orderService, 'findExistingDraft').mockResolvedValue(null);
        await orderService.upsertDraft({
            draftId: null,
            tenant_id: 't',
            customer_id: 'c',
            seller_id: 's',
            subtotal: 1,
            total_amount: 1,
            items: [],
        });
        spy.mockRestore();
        expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ origin: 'interno', status: 'Draft' }));
    });
});

describe('orderService.approveWebOrder', () => {
    it('llama approve_web_order con el id y devuelve el texto', async () => {
        mocks.rpc.mockResolvedValue({ data: 'PED-1', error: null });
        const res = await orderService.approveWebOrder('abc');
        expect(mocks.rpc).toHaveBeenCalledWith('approve_web_order', { p_order_id: 'abc' });
        expect(res).toBe('PED-1');
    });

    it.each([
        ['42501', 'forbidden', 'orders.web.errors.forbidden'],
        ['WA001', 'invalid_status', 'orders.web.errors.invalid_status'],
        ['WA002', 'insufficient_stock', 'orders.web.insufficientStock'],
        ['WA003', 'invalid_reason', 'orders.web.errors.invalid_reason'],
        ['WA004', 'not_found', 'orders.web.errors.not_found'],
        ['WA005', 'locked', 'orders.web.errors.locked'],
        ['XX999', 'generic', 'orders.web.errors.generic'],
    ])('mapea SQLSTATE %s a %s', async (code, kind, key) => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code, message: 'msg del server' } });
        const err = await orderService.approveWebOrder('abc').catch((e) => e);
        expect(err).toBeInstanceOf(WebOrderError);
        expect(err.kind).toBe(kind);
        expect(err.i18nKey).toBe(key);
    });

    it('WA002 conserva el mensaje del servidor (admin-facing)', async () => {
        mocks.rpc.mockResolvedValue({
            data: null,
            error: { code: 'WA002', message: 'Stock insuficiente: Pera lote L1 (pedido 5, disponible 2)' },
        });
        const err = await orderService.approveWebOrder('abc').catch((e) => e);
        expect(err.serverMessage).toContain('Pera lote L1');
    });

    it('los demas errores NO propagan el mensaje crudo de la base', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'XX999', message: 'relation x does not exist' } });
        const err = await orderService.approveWebOrder('abc').catch((e) => e);
        expect(err.serverMessage).toBeUndefined();
    });
});

describe('orderService.rejectWebOrder', () => {
    it('envia id y motivo recortado', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: null });
        await orderService.rejectWebOrder('abc', '  sin stock  ');
        expect(mocks.rpc).toHaveBeenCalledWith('reject_web_order', { p_order_id: 'abc', p_reason: 'sin stock' });
    });

    it('motivo vacio o en blanco falla en cliente SIN llamar al RPC', async () => {
        for (const reason of ['', '   ', '\n\t']) {
            const err = await orderService.rejectWebOrder('abc', reason).catch((e) => e);
            expect(err).toBeInstanceOf(WebOrderError);
            expect(err.kind).toBe('invalid_reason');
        }
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('WA001 (ya procesado) se traduce', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'WA001', message: 'x' } });
        const err = await orderService.rejectWebOrder('abc', 'motivo').catch((e) => e);
        expect(err.kind).toBe('invalid_status');
    });
});

describe('orderService.listPendingWebOrders', () => {
    it('mapea el jsonb a pedidos con cliente e items', async () => {
        mocks.rpc.mockResolvedValue({
            data: [
                {
                    id: 'o1',
                    order_number: 'PED-1',
                    created_at: '2026-12-02T10:00:00Z',
                    notes: 'rapido',
                    subtotal: 10,
                    total_amount: 10,
                    customer: { id: 'c1', name: 'Ana', business_name: 'Tienda Ana', phone: '7000', email: 'a@a.com', address: 'X', department: 'SS', municipality: 'SS' },
                    items: [{ id: 'i1', product_id: 'p1', name: 'Pera', caliber: '1', quality: 'A', lot: 'L1', quantity: 2, unit_price: 5, total_price: 10, available_quantity: 7 }],
                },
            ],
            error: null,
        });
        const res = await orderService.listPendingWebOrders();
        expect(mocks.rpc).toHaveBeenCalledWith('list_pending_web_orders');
        expect(res).toHaveLength(1);
        expect(res[0].orderNumber).toBe('PED-1');
        expect(res[0].customer.businessName).toBe('Tienda Ana');
        expect(res[0].items[0]).toMatchObject({ name: 'Pera', lot: 'L1', quantity: 2, availableQuantity: 7 });
        expect(res[0].totalAmount).toBe(10);
    });

    it('mapea channel y customer.source (E4.2); ausentes => tienda / null', async () => {
        mocks.rpc.mockResolvedValue({
            data: [
                { id: 'o1', order_number: 'PED-1', created_at: 'x', channel: 'whatsapp', customer: { id: 'c1', source: 'whatsapp' }, items: [] },
                { id: 'o2', order_number: 'PED-2', created_at: 'x', channel: 'tienda', customer: { id: 'c2', source: null }, items: [] },
                { id: 'o3', order_number: 'PED-3', created_at: 'x', customer: { id: 'c3' }, items: [] },
                { id: 'o4', order_number: 'PED-4', created_at: 'x', channel: 'otro', customer: { id: 'c4', source: 'otro' }, items: [] },
            ],
            error: null,
        });
        const res = await orderService.listPendingWebOrders();
        expect(res.map((o) => o.channel)).toEqual(['whatsapp', 'tienda', 'tienda', 'tienda']);
        expect(res.map((o) => o.customer.source)).toEqual(['whatsapp', null, null, null]);
    });

    it('null del RPC => lista vacia', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: null });
        expect(await orderService.listPendingWebOrders()).toEqual([]);
    });

    it('error 42501 => WebOrderError forbidden', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'forbidden' } });
        const err = await orderService.listPendingWebOrders().catch((e) => e);
        expect(err).toBeInstanceOf(WebOrderError);
        expect(err.kind).toBe('forbidden');
    });
});

describe('orderService - columna channel en los SELECT de pedidos (E4.2)', () => {
    it('el SELECT del listado/exportacion incluye channel', () => {
        expect(ORDER_LIST_SELECT).toMatch(/\bchannel\b/);
        expect(ORDER_LIST_SELECT).toMatch(/\borigin\b/);
    });

    it('getOrderById pide channel', async () => {
        await orderService.getOrderById('o1');
        expect(mocks.select).toHaveBeenCalledTimes(1);
        expect(String(mocks.select.mock.calls[0][0])).toMatch(/\bchannel\b/);
    });
});
