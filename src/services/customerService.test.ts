import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    calls: [] as Array<[string, unknown[]]>,
    result: { data: [] as unknown[], error: null as unknown, count: 0 as number | null },
}));

vi.mock('../config/supabaseClient', () => {
    const builder: Record<string, unknown> = {};
    for (const m of ['select', 'or', 'eq', 'ilike', 'is', 'order']) {
        builder[m] = (...args: unknown[]) => {
            mocks.calls.push([m, args]);
            return builder;
        };
    }
    builder.range = (...args: unknown[]) => {
        mocks.calls.push(['range', args]);
        return Promise.resolve(mocks.result);
    };
    return { supabase: { from: () => builder } };
});

import { customerService } from './customerService';

const callsOf = (m: string) => mocks.calls.filter(([name]) => name === m).map(([, a]) => a);

beforeEach(() => {
    mocks.calls.length = 0;
    mocks.result = { data: [], error: null, count: 0 };
});

describe('customerService.getCustomers - hideGuests (E4.3)', () => {
    it('hideGuests:true excluye invitados con is("source", null)', async () => {
        await customerService.getCustomers(1, '', { hideGuests: true });
        expect(callsOf('is')).toContainEqual(['source', null]);
    });

    it.each([[{ hideGuests: false }], [{}], [undefined]])('sin hideGuests (%j) NO filtra por source', async (filters) => {
        await customerService.getCustomers(1, '', filters as never);
        expect(callsOf('is').some(([col]) => col === 'source')).toBe(false);
    });

    it('conserva el filtro de borrados y el resto de filtros junto con hideGuests', async () => {
        await customerService.getCustomers(1, 'ana', { hideGuests: true, status: 'activo', price_type: 'cliente' });
        expect(callsOf('is')).toContainEqual(['deleted_at', null]);
        expect(callsOf('eq')).toContainEqual(['status', 'activo']);
        expect(callsOf('eq')).toContainEqual(['price_type', 'cliente']);
        expect(callsOf('or')).toHaveLength(1);
    });

    it('el total paginado sale del count del servidor (que ya respeta el filtro)', async () => {
        mocks.result = { data: [{ id: 'c1' }], error: null, count: 41 };
        const res = await customerService.getCustomers(1, '', { hideGuests: true });
        expect(res.total).toBe(41);
        expect(res.data).toHaveLength(1);
        expect(callsOf('select')[0][1]).toEqual({ count: 'exact' });
    });

    it('propaga el error de supabase', async () => {
        mocks.result = { data: [], error: new Error('boom'), count: null };
        await expect(customerService.getCustomers(1, '', { hideGuests: true })).rejects.toThrow('boom');
    });
});
