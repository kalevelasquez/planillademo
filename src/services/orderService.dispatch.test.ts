import { describe, it, expect, vi, beforeEach } from 'vitest';

type Call = [string, unknown[]];
type Result = { data: unknown; error: unknown; count?: number | null };

/** Un builder por `supabase.from(...)`: registra llamadas y resuelve segun el status filtrado. */
const state: {
    builders: Array<{ table: string; calls: Call[] }>;
    byStatus: Record<string, Result>;
    byId: Result;
    customers: Result;
    update: Result;
    rpcCalls: Array<{ fn: string; args: unknown }>;
    rpc: Result;
} = {
    builders: [],
    byStatus: {},
    byId: { data: null, error: null },
    customers: { data: [], error: null },
    update: { data: [{ id: 'o1' }], error: null },
    rpcCalls: [],
    rpc: { data: null, error: null },
};

const makeBuilder = (table: string) => {
    const calls: Call[] = [];
    state.builders.push({ table, calls });
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'is', 'or', 'ilike', 'order', 'range', 'limit', 'update']) {
        b[m] = (...args: unknown[]) => { calls.push([m, args]); return b; };
    }
    b.maybeSingle = (...args: unknown[]) => { calls.push(['maybeSingle', args]); return Promise.resolve(state.byId); };
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
        const status = calls.find(([m, a]) => m === 'eq' && a[0] === 'status')?.[1][1] as string | undefined;
        const isUpdate = calls.some(([m]) => m === 'update');
        let result: Result;
        if (table === 'customers') result = state.customers;
        else if (isUpdate) result = state.update;
        else result = (status && state.byStatus[status]) || { data: [], error: null, count: 0 };
        return Promise.resolve(result).then(resolve, reject);
    };
    return b;
};

vi.mock('./authService', () => ({ supabase: {
    from: (t: string) => makeBuilder(t),
    rpc: (fn: string, args: unknown) => { state.rpcCalls.push({ fn, args }); return Promise.resolve(state.rpc); },
} }));
vi.mock('../utils/logger', () => ({ Logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import {
    orderService, DISPATCH_SELECT, DispatchStaleError, DispatchError, toDispatchError,
} from './orderService';

const ordersBuilders = () => state.builders.filter(b => b.table === 'orders');
const callsOf = (b: { calls: Call[] }, method: string) => b.calls.filter(([m]) => m === method).map(([, a]) => a);
const builderFor = (status: string) =>
    ordersBuilders().find(b => callsOf(b, 'eq').some(a => a[0] === 'status' && a[1] === status))!;

const q = (column: string, status: string, over: Record<string, unknown> = {}) => ({
    column, filters: { status }, orderBy: 'created_at' as const, ascending: true, limit: 10, ...over,
});
const QUERIES = [
    q('por-preparar', 'Approved'),
    q('en-preparacion', 'In Preparation', { limit: 20 }),
    q('entregados', 'Delivered', { orderBy: 'delivered_at', ascending: false, deliveredSince: '2026-12-08T12:00:00.000Z', limit: 30 }),
];

beforeEach(() => {
    state.builders = [];
    state.byStatus = {};
    state.byId = { data: null, error: null };
    state.customers = { data: [], error: null };
    state.update = { data: [{ id: 'o1' }], error: null };
    state.rpcCalls = [];
    state.rpc = { data: null, error: null };
});

describe('DISPATCH_SELECT', () => {
    it('incluye cliente con direccion/contacto, vendedor, despachador y campos del panel', () => {
        expect(DISPATCH_SELECT).toContain('customers(id, business_name, contact_name, phone, address, department, municipality');
        expect(DISPATCH_SELECT).toContain('creator:user_profiles!orders_seller_id_fkey(full_name)');
        expect(DISPATCH_SELECT).toContain('dispatcher:user_profiles!orders_handled_by_fkey(full_name)');
        for (const col of ['notes', 'total_amount', 'delivered_at', 'handled_by']) {
            expect(DISPATCH_SELECT).toMatch(new RegExp(`\\b${col}\\b`));
        }
    });

    it('incluye items con producto (calibre, calidad, lote e imagen)', () => {
        expect(DISPATCH_SELECT).toContain(
            'order_items(id, quantity, products(id, name, caliber, quality, shipment_number, image_url))'
        );
    });
});

describe('orderService.getDispatchColumns', () => {
    it('lanza 3 consultas (una por columna) con count exacto, tenant y range(0, limit-1)', async () => {
        state.byStatus.Approved = { data: [{ id: 'a1' }], error: null, count: 25 };
        state.byStatus['In Preparation'] = { data: [], error: null, count: 0 };
        state.byStatus.Delivered = { data: [{ id: 'd1' }], error: null, count: 1 };

        const result = await orderService.getDispatchColumns('t1', '', QUERIES);

        expect(ordersBuilders()).toHaveLength(3);
        for (const b of ordersBuilders()) {
            expect(callsOf(b, 'select')[0]).toEqual([DISPATCH_SELECT, { count: 'exact' }]);
            expect(callsOf(b, 'eq')).toContainEqual(['tenant_id', 't1']);
        }
        expect(callsOf(builderFor('Approved'), 'range')).toEqual([[0, 9]]);
        expect(callsOf(builderFor('In Preparation'), 'range')).toEqual([[0, 19]]);
        expect(callsOf(builderFor('Delivered'), 'range')).toEqual([[0, 29]]);
        expect(result['por-preparar']).toEqual({ data: [{ id: 'a1' }], count: 25, error: null });
        expect(result['en-preparacion']).toEqual({ data: [], count: 0, error: null });
        expect(result.entregados.count).toBe(1);
    });

    it('orden por columna: created_at asc para Por preparar; delivered_at desc para Entregados', async () => {
        await orderService.getDispatchColumns('t1', '', QUERIES);
        expect(callsOf(builderFor('Approved'), 'order')).toEqual([['created_at', { ascending: true }]]);
        expect(callsOf(builderFor('Delivered'), 'order')).toEqual([['delivered_at', { ascending: false }]]);
    });

    it('ventana de Entregados: delivered_at >= deliveredSince solo en esa columna', async () => {
        await orderService.getDispatchColumns('t1', '', QUERIES);
        expect(callsOf(builderFor('Delivered'), 'gte')).toEqual([['delivered_at', '2026-12-08T12:00:00.000Z']]);
        expect(callsOf(builderFor('Approved'), 'gte')).toEqual([]);
    });

    it('filtros de despachador y fechas se aplican a cada columna que los trae', async () => {
        const queries = QUERIES.map(c => ({
            ...c, filters: { ...c.filters, handledBy: 'none', dateFrom: '2026-12-01', dateTo: '2026-12-10' },
        }));
        await orderService.getDispatchColumns('t1', '', queries);
        for (const b of ordersBuilders()) {
            expect(callsOf(b, 'is')).toEqual([['handled_by', null]]);
            expect(callsOf(b, 'gte')).toContainEqual(['created_at', '2026-12-01T00:00:00']);
            expect(callsOf(b, 'lte')).toEqual([['created_at', '2026-12-10T23:59:59Z']]);
        }
    });

    it('busqueda: UNA sola pre-consulta de clientes y el mismo or() en las 3 columnas', async () => {
        state.customers = { data: [{ id: 'c1' }, { id: 'c2' }], error: null };
        await orderService.getDispatchColumns('t1', 'Maria', QUERIES);

        const customerQueries = state.builders.filter(b => b.table === 'customers');
        expect(customerQueries).toHaveLength(1);
        expect(callsOf(customerQueries[0], 'eq')).toContainEqual(['tenant_id', 't1']);
        for (const b of ordersBuilders()) {
            expect(callsOf(b, 'or')).toEqual([['order_number.ilike.%Maria%,customer_id.in.(c1,c2)']]);
        }
    });

    it('caracteres especiales "a,b)(" se sanitizan y no rompen el or()', async () => {
        await orderService.getDispatchColumns('t1', 'a,b)(', QUERIES);
        for (const b of ordersBuilders()) {
            expect(callsOf(b, 'or')).toEqual([['order_number.ilike.%ab%']]);
        }
    });

    it('sin busqueda (o vacia tras sanitizar): no consulta clientes ni aplica or()', async () => {
        await orderService.getDispatchColumns('t1', ',()', QUERIES);
        expect(state.builders.filter(b => b.table === 'customers')).toHaveLength(0);
        for (const b of ordersBuilders()) expect(callsOf(b, 'or')).toEqual([]);
    });

    it('aislamiento de error por columna: una falla, las otras devuelven datos', async () => {
        const boom = new Error('boom');
        state.byStatus.Approved = { data: [{ id: 'a1' }], error: null, count: 1 };
        state.byStatus['In Preparation'] = { data: null, error: boom, count: null };
        state.byStatus.Delivered = { data: [{ id: 'd1' }], error: null, count: 1 };

        const result = await orderService.getDispatchColumns('t1', '', QUERIES);

        expect(result['en-preparacion']).toEqual({ data: [], count: 0, error: boom });
        expect(result['por-preparar']).toEqual({ data: [{ id: 'a1' }], count: 1, error: null });
        expect(result.entregados.data).toEqual([{ id: 'd1' }]);
    });
});

describe('orderService.getDispatchOrder', () => {
    it('trae un pedido por id y tenant con DISPATCH_SELECT', async () => {
        state.byId = { data: { id: 'o9', status: 'In Preparation' }, error: null };
        const order = await orderService.getDispatchOrder('o9', 't1');

        expect(order).toEqual({ id: 'o9', status: 'In Preparation' });
        const [b] = ordersBuilders();
        expect(callsOf(b, 'select')[0]).toEqual([DISPATCH_SELECT]);
        expect(callsOf(b, 'eq')).toEqual(expect.arrayContaining([['id', 'o9'], ['tenant_id', 't1']]));
    });

    it('S2: solo estados de Despacho (Draft y Pending no existen para el deep link)', async () => {
        state.byId = { data: null, error: null };
        await orderService.getDispatchOrder('o9', 't1');
        const [b] = ordersBuilders();
        expect(callsOf(b, 'in')).toEqual([
            ['status', ['Approved', 'In Preparation', 'Delivered', 'Cancelled']],
        ]);
    });

    it('no encontrado (o sin acceso por RLS) -> null', async () => {
        state.byId = { data: null, error: null };
        expect(await orderService.getDispatchOrder('nope', 't1')).toBeNull();
    });

    it('error del servidor -> lanza', async () => {
        state.byId = { data: null, error: new Error('db') };
        await expect(orderService.getDispatchOrder('o9', 't1')).rejects.toThrow('db');
    });
});

describe('toDispatchError (mapper unico de errores del servidor)', () => {
    it.each([
        ['WA001', 'stale', 'dispatch.errors.stale'],
        ['42501', 'forbidden', 'dispatch.errors.forbidden'],
        ['WA004', 'notFound', 'dispatch.errors.notFound'],
        ['WA006', 'invalidDispatcher', 'dispatch.errors.invalidDispatcher'],
        ['22023', 'invalidInput', 'dispatch.errors.assign'],
        ['XX000', 'generic', 'dispatch.errors.generic'],
    ])('code %s -> kind %s / %s', (code, kind, i18nKey) => {
        const err = toDispatchError({ code, message: 'm' });
        expect(err).toBeInstanceOf(DispatchError);
        expect(err.kind).toBe(kind);
        expect(err.i18nKey).toBe(i18nKey);
    });

    it('WA001 produce DispatchStaleError (los instanceof existentes siguen funcionando)', () => {
        const err = toDispatchError({ code: 'WA001' });
        expect(err).toBeInstanceOf(DispatchStaleError);
        expect(err).toBeInstanceOf(DispatchError);
        expect(new DispatchStaleError().kind).toBe('stale');
    });

    it('sin code -> generic; los demas codigos NO son DispatchStaleError', () => {
        expect(toDispatchError({ message: 'x' }).kind).toBe('generic');
        expect(toDispatchError({ code: '42501' })).not.toBeInstanceOf(DispatchStaleError);
    });
});

describe('orderService.startPreparation / completeDelivery / cancelDispatchOrder (RPC)', () => {
    it.each([
        ['startPreparation', 'start_order_preparation'],
        ['completeDelivery', 'confirm_order_delivery'],
        ['cancelDispatchOrder', 'cancel_dispatch_order'],
    ] as const)('%s llama rpc %s con p_order_id y no toca la tabla', async (method, fn) => {
        state.rpc = { data: 'PED-1', error: null };
        await expect(orderService[method]('o1')).resolves.toBeUndefined();
        expect(state.rpcCalls).toEqual([{ fn, args: { p_order_id: 'o1' } }]);
        expect(state.builders).toHaveLength(0);
    });

    it.each([
        ['startPreparation'], ['completeDelivery'], ['cancelDispatchOrder'],
    ] as const)('%s: WA001 -> DispatchStaleError, 42501 -> forbidden, WA004 -> notFound', async method => {
        state.rpc = { data: null, error: { code: 'WA001', message: 'invalid_state' } };
        await expect(orderService[method]('o1')).rejects.toBeInstanceOf(DispatchStaleError);
        state.rpc = { data: null, error: { code: '42501', message: 'forbidden' } };
        await expect(orderService[method]('o1')).rejects.toMatchObject({ kind: 'forbidden', i18nKey: 'dispatch.errors.forbidden' });
        state.rpc = { data: null, error: { code: 'WA004', message: 'order_not_found' } };
        await expect(orderService[method]('o1')).rejects.toMatchObject({ kind: 'notFound' });
    });

    it('un error desconocido de DB -> DispatchError generic (no stale)', async () => {
        state.rpc = { data: null, error: { code: '08006', message: 'conn' } };
        const err = await orderService.completeDelivery('o1').catch(e => e);
        expect(err).toBeInstanceOf(DispatchError);
        expect(err).not.toBeInstanceOf(DispatchStaleError);
        expect(err.kind).toBe('generic');
    });

    it('cancelOrder (resto de pantallas) NO cambia: sin guarda de estado ni RPC', async () => {
        await orderService.cancelOrder('o1');
        const [b] = ordersBuilders();
        expect(callsOf(b, 'in')).toEqual([]);
        expect(callsOf(b, 'select')).toEqual([]);
        expect(state.rpcCalls).toEqual([]);
    });
});

describe('orderService.assignDispatcher', () => {
    it('llama assign_order_dispatcher con p_order_ids/p_dispatcher_id y mapea el resultado', async () => {
        state.rpc = { data: [
            { id: 'a', ok: true, code: null, order_number: 'PED-1' },
            { id: 'b', ok: false, code: 'WA001', order_number: 'PED-2' },
            { id: 'c', ok: false, code: 'WA004' },
        ], error: null };
        const res = await orderService.assignDispatcher(['a', 'b', 'c'], 'd1');
        expect(state.rpcCalls).toEqual([{ fn: 'assign_order_dispatcher', args: { p_order_ids: ['a', 'b', 'c'], p_dispatcher_id: 'd1' } }]);
        expect(res).toEqual([
            { id: 'a', ok: true, code: null, orderNumber: 'PED-1' },
            { id: 'b', ok: false, code: 'WA001', orderNumber: 'PED-2' },
            { id: 'c', ok: false, code: 'WA004', orderNumber: null },
        ]);
    });

    it('dispatcherId null (quitar) se envia como p_dispatcher_id null', async () => {
        state.rpc = { data: [{ id: 'a', ok: true, code: null, order_number: 'PED-1' }], error: null };
        await orderService.assignDispatcher(['a'], null);
        expect(state.rpcCalls[0].args).toEqual({ p_order_ids: ['a'], p_dispatcher_id: null });
    });

    it('errores a nivel RPC pasan por el mapper (WA006, 42501, 22023)', async () => {
        state.rpc = { data: null, error: { code: 'WA006', message: 'x' } };
        await expect(orderService.assignDispatcher(['a'], 'd1')).rejects.toMatchObject({ kind: 'invalidDispatcher' });
        state.rpc = { data: null, error: { code: '42501', message: 'x' } };
        await expect(orderService.assignDispatcher(['a'], 'd1')).rejects.toMatchObject({ kind: 'forbidden' });
        state.rpc = { data: null, error: { code: '22023', message: 'x' } };
        await expect(orderService.assignDispatcher([], 'd1')).rejects.toMatchObject({ kind: 'invalidInput' });
    });

    it('data null -> lista vacia', async () => {
        state.rpc = { data: null, error: null };
        await expect(orderService.assignDispatcher(['a'], 'd1')).resolves.toEqual([]);
    });
});
