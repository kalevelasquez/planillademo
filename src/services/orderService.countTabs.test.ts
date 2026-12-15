import { describe, it, expect, vi } from 'vitest';

const COUNTS: Record<string, number> = {
    Draft: 1, Pending: 2, Approved: 3, 'In Preparation': 4, Delivered: 5, Cancelled: 6,
};
let lastCalls: Array<[string, unknown[]]> = [];

// Un builder nuevo por from(): countTabCounts dispara 7 consultas en paralelo.
const makeBuilder = () => {
    const calls: Array<[string, unknown[]]> = [];
    lastCalls = calls;
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq']) {
        b[m] = (...args: unknown[]) => { calls.push([m, args]); return b; };
    }
    b.then = (resolve: (v: unknown) => unknown) => {
        const status = calls.find(([m, a]) => m === 'eq' && a[0] === 'status')?.[1][1] as string | undefined;
        return Promise.resolve({ count: status ? COUNTS[status] : 21, error: null }).then(resolve);
    };
    return b;
};

vi.mock('./authService', () => ({ supabase: { from: () => makeBuilder() } }));

import { orderService } from './orderService';

describe('orderService.countByStatus (status opcional)', () => {
    it('sin status cuenta todos del tenant (sin filtro de status)', async () => {
        const n = await orderService.countByStatus('t1');
        expect(n).toBe(21);
        expect(lastCalls).toContainEqual(['eq', ['tenant_id', 't1']]);
        expect(lastCalls.some(([m, a]) => m === 'eq' && a[0] === 'status')).toBe(false);
    });

    it('con status filtra', async () => {
        expect(await orderService.countByStatus('t1', 'Pending')).toBe(2);
        expect(lastCalls).toContainEqual(['eq', ['status', 'Pending']]);
    });
});

describe('orderService.countTabCounts', () => {
    it('devuelve el conteo de los 6 estados mas el total', async () => {
        const res = await orderService.countTabCounts('t1');
        expect(res).toEqual({
            'por-aprobar': 2, borrador: 1, aprobado: 3, 'en-preparacion': 4, entregado: 5, cancelado: 6, todos: 21,
        });
    });
});
