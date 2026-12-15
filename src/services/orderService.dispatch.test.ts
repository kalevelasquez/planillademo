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
} = {
    builders: [],
    byStatus: {},
    byId: { data: null, error: null },
    customers: { data: [], error: null },
    update: { data: [{ id: 'o1' }], error: null },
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

vi.mock('./authService', () => ({ supabase: { from: (t: string) => makeBuilder(t) } }));
vi.mock('../utils/logger', () => ({ Logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import {
    orderService, DISPATCH_SELECT, DispatchStaleError,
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

    it('no encontrado (o sin acceso por RLS) -> null', async () => {
        state.byId = { data: null, error: null };
        expect(await orderService.getDispatchOrder('nope', 't1')).toBeNull();
    });

    it('error del servidor -> lanza', async () => {
        state.byId = { data: null, error: new Error('db') };
        await expect(orderService.getDispatchOrder('o9', 't1')).rejects.toThrow('db');
    });
});

describe('orderService.startPreparation / completeDelivery (deteccion de estado viejo)', () => {
    it('startPreparation: exito conserva handled_by = actor y pide select(id)', async () => {
        await expect(orderService.startPreparation('o1', 'u1')).resolves.toBeUndefined();
        const [b] = ordersBuilders();
        const [payload] = callsOf(b, 'update')[0] as [Record<string, unknown>];
        expect(payload).toMatchObject({ status: 'In Preparation', handled_by: 'u1' });
        expect(callsOf(b, 'eq')).toEqual(expect.arrayContaining([['id', 'o1'], ['status', 'Approved']]));
        expect(callsOf(b, 'select')).toEqual([['id']]);
    });

    it('startPreparation: 0 filas actualizadas -> DispatchStaleError', async () => {
        state.update = { data: [], error: null };
        await expect(orderService.startPreparation('o1', 'u1')).rejects.toBeInstanceOf(DispatchStaleError);
    });

    it('completeDelivery: exito escribe Delivered + delivered_at y pide select(id)', async () => {
        await expect(orderService.completeDelivery('o1')).resolves.toBeUndefined();
        const [b] = ordersBuilders();
        const [payload] = callsOf(b, 'update')[0] as [Record<string, unknown>];
        expect(payload).toMatchObject({ status: 'Delivered' });
        expect(typeof payload.delivered_at).toBe('string');
        expect(callsOf(b, 'eq')).toContainEqual(['status', 'In Preparation']);
        expect(callsOf(b, 'select')).toEqual([['id']]);
    });

    it('completeDelivery: 0 filas -> DispatchStaleError', async () => {
        state.update = { data: [], error: null };
        await expect(orderService.completeDelivery('o1')).rejects.toBeInstanceOf(DispatchStaleError);
    });

    it('cancelDispatchOrder: solo cancela desde Approved / In Preparation y pide select(id)', async () => {
        await expect(orderService.cancelDispatchOrder('o1')).resolves.toBeUndefined();
        const [b] = ordersBuilders();
        const [payload] = callsOf(b, 'update')[0] as [Record<string, unknown>];
        expect(payload).toEqual({ status: 'Cancelled' });
        expect(callsOf(b, 'eq')).toContainEqual(['id', 'o1']);
        expect(callsOf(b, 'in')).toEqual([['status', ['Approved', 'In Preparation']]]);
        expect(callsOf(b, 'select')).toEqual([['id']]);
    });

    it('cancelDispatchOrder: 0 filas (ya Entregado/Cancelado por otro usuario) -> DispatchStaleError', async () => {
        state.update = { data: [], error: null };
        await expect(orderService.cancelDispatchOrder('o1')).rejects.toBeInstanceOf(DispatchStaleError);
    });

    it('cancelOrder (resto de pantallas) NO cambia: sin guarda de estado', async () => {
        await orderService.cancelOrder('o1');
        const [b] = ordersBuilders();
        expect(callsOf(b, 'in')).toEqual([]);
        expect(callsOf(b, 'select')).toEqual([]);
    });

    it('un error real de DB se propaga tal cual (no es stale)', async () => {
        const dbError = new Error('rls');
        state.update = { data: null, error: dbError };
        await expect(orderService.startPreparation('o1', 'u1')).rejects.toBe(dbError);
        await expect(orderService.completeDelivery('o1')).rejects.toBe(dbError);
    });
});
