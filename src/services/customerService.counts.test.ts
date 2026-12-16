import { describe, it, expect, vi, beforeEach } from 'vitest';

type Call = [string, unknown[]];

const mocks = vi.hoisted(() => ({
    builders: [] as Array<{ calls: Array<[string, unknown[]]> }>,
    /** Decide el count de cada consulta segun los filtros que recibio (asi se prueba tambien el predicado). */
    countFor: (() => 0) as (calls: Array<[string, unknown[]]>) => number | null,
    error: null as unknown,
    rangeResult: { data: [] as unknown[], error: null as unknown, count: 0 as number | null },
}));

vi.mock('../config/supabaseClient', () => {
    const makeBuilder = () => {
        const calls: Call[] = [];
        mocks.builders.push({ calls });
        const builder: Record<string, unknown> = {};
        for (const m of ['select', 'or', 'eq', 'ilike', 'is', 'order']) {
            builder[m] = (...args: unknown[]) => {
                calls.push([m, args]);
                return builder;
            };
        }
        builder.range = () => Promise.resolve(mocks.rangeResult);
        // await builder => resultado del head count
        builder.then = (resolve: (v: unknown) => unknown) =>
            resolve({ data: null, error: mocks.error, count: mocks.error ? null : mocks.countFor(calls) });
        return builder;
    };
    return { supabase: { from: () => makeBuilder() } };
});

import { customerService } from './customerService';

const has = (calls: Call[], m: string, ...args: unknown[]) =>
    calls.some(([name, a]) => name === m && a.length === args.length && a.every((x, i) => x === args[i]));

/** Count por chip a partir de los filtros: permite verificar que cada consulta lleva el predicado correcto. */
const COUNTS = { all: 11, mayoreo: 5, cliente: 5, empleado: 1, inactive: 2, unassigned: 3, eligible: 9 };
const classify = (calls: Call[]): keyof typeof COUNTS => {
    if (has(calls, 'is', 'assigned_seller_id', null)) return 'unassigned';
    if (has(calls, 'eq', 'status', 'inactivo')) return 'inactive';
    if (has(calls, 'eq', 'status', 'activo')) return 'eligible';
    if (has(calls, 'eq', 'price_type', 'mayoreo')) return 'mayoreo';
    if (has(calls, 'eq', 'price_type', 'cliente')) return 'cliente';
    if (has(calls, 'eq', 'price_type', 'empleado')) return 'empleado';
    return 'all';
};

beforeEach(() => {
    mocks.builders.length = 0;
    mocks.error = null;
    mocks.countFor = (calls) => COUNTS[classify(calls)];
    mocks.rangeResult = { data: [], error: null, count: 0 };
});

describe('customerService.getCustomers - filtro unassigned (R4b)', () => {
    it('unassigned:true agrega is("assigned_seller_id", null)', async () => {
        await customerService.getCustomers(1, '', { unassigned: true });
        expect(has(mocks.builders[0].calls, 'is', 'assigned_seller_id', null)).toBe(true);
    });

    it.each([[{ unassigned: false }], [{}], [undefined]])('sin unassigned (%j) NO filtra por vendedor', async (filters) => {
        await customerService.getCustomers(1, '', filters as never);
        expect(mocks.builders[0].calls.some(([m, a]) => m === 'is' && a[0] === 'assigned_seller_id')).toBe(false);
    });

    it('se combina con status y hideGuests y conserva el filtro de borrados', async () => {
        await customerService.getCustomers(1, '', { unassigned: true, status: 'activo', hideGuests: true });
        const calls = mocks.builders[0].calls;
        expect(has(calls, 'is', 'assigned_seller_id', null)).toBe(true);
        expect(has(calls, 'eq', 'status', 'activo')).toBe(true);
        expect(has(calls, 'is', 'source', null)).toBe(true);
        expect(has(calls, 'is', 'deleted_at', null)).toBe(true);
    });
});

describe('customerService.getCustomerCounts (R4b, D3/D4)', () => {
    it('lanza 7 head counts (todos, 3 precios, inactivos, sin vendedor, elegibles) y mapea cada uno', async () => {
        const res = await customerService.getCustomerCounts({ hideGuests: true });
        expect(mocks.builders).toHaveLength(7);
        expect(res).toEqual(COUNTS);
        for (const b of mocks.builders) {
            expect(b.calls.find(([m]) => m === 'select')![1]).toEqual(['id', { count: 'exact', head: true }]);
        }
    });

    it('excluye borrados en TODAS las consultas', async () => {
        await customerService.getCustomerCounts({ hideGuests: false });
        expect(mocks.builders.every((b) => has(b.calls, 'is', 'deleted_at', null))).toBe(true);
    });

    it('hideGuests:true filtra source IS NULL en todas', async () => {
        await customerService.getCustomerCounts({ hideGuests: true });
        expect(mocks.builders.every((b) => has(b.calls, 'is', 'source', null))).toBe(true);
    });

    it('hideGuests:false NO filtra invitados en los conteos de chips, pero si en sin-vendedor y elegibles (D4)', async () => {
        await customerService.getCustomerCounts({ hideGuests: false });
        const withSource = mocks.builders.filter((b) => has(b.calls, 'is', 'source', null));
        // sin vendedor + elegibles siguen excluyendo invitados: son lo que el envio en grupo puede arreglar
        expect(withSource).toHaveLength(2);
        const kinds = withSource.map((b) => classify(b.calls)).sort();
        expect(kinds).toEqual(['eligible', 'unassigned']);
    });

    it('sin vendedor = activo + sin vendedor + no invitado (independiente del toggle)', async () => {
        await customerService.getCustomerCounts({ hideGuests: false });
        const unassigned = mocks.builders.find((b) => classify(b.calls) === 'unassigned')!;
        expect(has(unassigned.calls, 'eq', 'status', 'activo')).toBe(true);
        expect(has(unassigned.calls, 'is', 'source', null)).toBe(true);
        expect(has(unassigned.calls, 'is', 'assigned_seller_id', null)).toBe(true);
    });

    it('los chips de precio e inactivos no filtran por status activo (inactivos siguen en Todos y precio)', async () => {
        await customerService.getCustomerCounts({ hideGuests: true });
        const price = mocks.builders.filter((b) => ['mayoreo', 'cliente', 'empleado'].includes(classify(b.calls)));
        expect(price).toHaveLength(3);
        expect(price.some((b) => has(b.calls, 'eq', 'status', 'activo'))).toBe(false);
        const all = mocks.builders.find((b) => classify(b.calls) === 'all')!;
        expect(all.calls.some(([m, a]) => m === 'eq' && a[0] === 'status')).toBe(false);
    });

    it('un count nulo se normaliza a 0', async () => {
        mocks.countFor = () => null;
        const res = await customerService.getCustomerCounts({ hideGuests: true });
        expect(res).toEqual({ all: 0, mayoreo: 0, cliente: 0, empleado: 0, inactive: 0, unassigned: 0, eligible: 0 });
    });

    it('propaga el error de supabase', async () => {
        mocks.error = new Error('boom');
        await expect(customerService.getCustomerCounts({ hideGuests: true })).rejects.toThrow('boom');
    });
});
