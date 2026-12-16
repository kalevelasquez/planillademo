import { describe, it, expect, vi, beforeEach } from 'vitest';

type Call = [string, unknown[]];
const state: { calls: Record<string, Call[]>; results: Record<string, { data: unknown; error: unknown; count?: number | null }>; froms: string[] } = {
    calls: {}, results: {}, froms: [],
};

const makeBuilder = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'lte', 'is', 'or', 'ilike', 'order', 'range', 'limit']) {
        b[m] = (...args: unknown[]) => { (state.calls[table] ??= []).push([m, args]); return b; };
    }
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve(state.results[table] ?? { data: [], error: null, count: 0 }).then(resolve, reject);
    return b;
};

vi.mock('./authService', () => ({
    supabase: { from: (t: string) => { state.froms.push(t); return makeBuilder(t); } },
}));

import { orderService, ORDER_LIST_SELECT, ORDER_WITH_ITEMS_SELECT } from './orderService';

const calls = (table: string, method: string) => (state.calls[table] ?? []).filter(([m]) => m === method).map(([, a]) => a);

describe('orderService.getOrders / getAllOrders (filtros y select)', () => {
    beforeEach(() => {
        state.calls = {}; state.froms = []; state.results = {};
    });

    it('ORDER_LIST_SELECT incluye direccion del cliente (address, department, municipality)', () => {
        expect(ORDER_LIST_SELECT).toContain('customers(id, business_name, contact_name, phone, address, department, municipality');
        expect(ORDER_LIST_SELECT).toMatch(/customers\([^)]*\bsource\b/);
    });

    it('ORDER_WITH_ITEMS_SELECT agrega order_items con products(...) disponibles', () => {
        expect(ORDER_WITH_ITEMS_SELECT.startsWith(ORDER_LIST_SELECT)).toBe(true);
        expect(ORDER_WITH_ITEMS_SELECT).toContain(
            'order_items(id, product_id, quantity, unit_price, total_price, products(id, name, caliber, quality, shipment_number, available_quantity, status))'
        );
    });

    it('siempre filtra por tenant, rango de 25 y orden descendente por defecto', async () => {
        state.results.orders = { data: [], error: null, count: 0 };
        await orderService.getOrders('t1', 2, '', undefined, 25);
        expect(calls('orders', 'eq')).toContainEqual(['tenant_id', 't1']);
        expect(calls('orders', 'range')).toEqual([[25, 49]]);
        expect(calls('orders', 'order')).toEqual([['created_at', { ascending: false }]]);
        expect(calls('orders', 'select')[0]).toEqual([ORDER_LIST_SELECT, { count: 'exact' }]);
    });

    it('ascending + withItems usa el select con items y orden ascendente', async () => {
        await orderService.getOrders('t1', 1, '', { status: 'Pending', ascending: true, withItems: true }, 25);
        expect(calls('orders', 'select')[0]).toEqual([ORDER_WITH_ITEMS_SELECT, { count: 'exact' }]);
        expect(calls('orders', 'order')).toEqual([['created_at', { ascending: true }]]);
        expect(calls('orders', 'eq')).toContainEqual(['status', 'Pending']);
    });

    it('canal web -> origin=web y channel=tienda', async () => {
        await orderService.getOrders('t1', 1, '', { channel: 'web' }, 25);
        expect(calls('orders', 'eq')).toEqual(expect.arrayContaining([['origin', 'web'], ['channel', 'tienda']]));
    });

    it('canal whatsapp -> channel=whatsapp (sin origin)', async () => {
        await orderService.getOrders('t1', 1, '', { channel: 'whatsapp' }, 25);
        expect(calls('orders', 'eq')).toContainEqual(['channel', 'whatsapp']);
        expect(calls('orders', 'eq').some(([c]) => c === 'origin')).toBe(false);
    });

    it('sin canal no agrega filtros de origen/canal', async () => {
        await orderService.getOrders('t1', 1, '', {}, 25);
        expect(calls('orders', 'eq').some(([c]) => c === 'origin' || c === 'channel')).toBe(false);
    });

    it("sellerId 'none' -> is(seller_id, null); id -> eq(seller_id)", async () => {
        await orderService.getOrders('t1', 1, '', { sellerId: 'none' }, 25);
        expect(calls('orders', 'is')).toEqual([['seller_id', null]]);
        expect(calls('orders', 'eq').some(([c]) => c === 'seller_id')).toBe(false);

        state.calls = {};
        await orderService.getOrders('t1', 1, '', { sellerId: 'u7' }, 25);
        expect(calls('orders', 'eq')).toContainEqual(['seller_id', 'u7']);
        expect(calls('orders', 'is')).toEqual([]);
    });

    it('fechas y customerId se aplican', async () => {
        await orderService.getOrders('t1', 1, '', { dateFrom: '2026-01-01', dateTo: '2026-01-31', customerId: 'c1' }, 25);
        expect(calls('orders', 'gte')).toEqual([['created_at', '2026-01-01T00:00:00']]);
        expect(calls('orders', 'lte')).toEqual([['created_at', '2026-01-31T23:59:59Z']]);
        expect(calls('orders', 'eq')).toContainEqual(['customer_id', 'c1']);
    });

    it('getAllOrders aplica los MISMOS filtros (canal, vendedor, ascending)', async () => {
        await orderService.getAllOrders('t1', '', { channel: 'web', sellerId: 'none', ascending: true });
        expect(calls('orders', 'eq')).toEqual(expect.arrayContaining([['tenant_id', 't1'], ['origin', 'web'], ['channel', 'tienda']]));
        expect(calls('orders', 'is')).toEqual([['seller_id', null]]);
        expect(calls('orders', 'order')).toEqual([['created_at', { ascending: true }]]);
    });

    it('getOrders(tenantId, page): firma posicional con limit por defecto 20 sigue vigente', async () => {
        await orderService.getOrders('t1', 1);
        expect(calls('orders', 'range')).toEqual([[0, 19]]);
    });
});

describe('orderService.getOrders (busqueda)', () => {
    beforeEach(() => {
        state.calls = {}; state.froms = []; state.results = {};
    });

    it('pre-consulta clientes con tenant, limit 50 y luego or(folio, customer_id.in)', async () => {
        state.results.customers = { data: [{ id: 'c1' }, { id: 'c2' }], error: null };
        await orderService.getOrders('t1', 1, 'Juan', undefined, 25);
        expect(state.froms).toEqual(['orders', 'customers']);
        expect(calls('customers', 'eq')).toContainEqual(['tenant_id', 't1']);
        expect(calls('customers', 'or')).toEqual([['business_name.ilike.%Juan%,contact_name.ilike.%Juan%']]);
        expect(calls('customers', 'limit')).toEqual([[50]]);
        expect(calls('orders', 'or')).toEqual([['order_number.ilike.%Juan%,customer_id.in.(c1,c2)']]);
    });

    it('telefono con guion se normaliza a digitos', async () => {
        state.results.customers = { data: [{ id: 'c9' }], error: null };
        await orderService.getOrders('t1', 1, '7777-1234', undefined, 25);
        expect(calls('customers', 'or')[0][0]).toContain('phone.ilike.%77771234%');
    });

    it('sin clientes coincidentes: solo folio', async () => {
        state.results.customers = { data: [], error: null };
        await orderService.getOrders('t1', 1, 'PED-9', undefined, 25);
        expect(calls('orders', 'or')).toEqual([['order_number.ilike.%PED-9%']]);
    });

    it('entrada "a,b)(" se sanitiza y no rompe el or()', async () => {
        state.results.customers = { data: [], error: null };
        await orderService.getOrders('t1', 1, 'a,b)(', undefined, 25);
        expect(calls('orders', 'or')).toEqual([['order_number.ilike.%ab%']]);
    });

    it('vacio tras sanitizar: no consulta clientes ni aplica or', async () => {
        await orderService.getOrders('t1', 1, ',()', undefined, 25);
        expect(state.froms).toEqual(['orders']);
        expect(calls('orders', 'or')).toEqual([]);
    });
});
