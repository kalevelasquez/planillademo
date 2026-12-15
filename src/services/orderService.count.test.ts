import { describe, it, expect, vi, beforeEach } from 'vitest';

// Builder thenable: el ultimo .eq() se "await-ea" directamente (head-only count).
const calls: Array<[string, unknown[]]> = [];
let result: { count: number | null; error: unknown } = { count: 0, error: null };
const builder: Record<string, unknown> = {};
for (const m of ['select', 'eq']) {
    builder[m] = (...args: unknown[]) => { calls.push([m, args]); return builder; };
}
builder.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
const from = vi.fn(() => builder);

vi.mock('./authService', () => ({ supabase: { from: (...a: unknown[]) => (from as (...x: unknown[]) => unknown)(...a) } }));

import { orderService } from './orderService';

describe('orderService.countByStatus', () => {
    beforeEach(() => {
        calls.length = 0;
        from.mockClear();
        result = { count: 0, error: null };
    });

    it('consulta orders con count exact head-only filtrado por tenant y status', async () => {
        result = { count: 5, error: null };
        const n = await orderService.countByStatus('t1', 'Pending');

        expect(from).toHaveBeenCalledWith('orders');
        expect(calls).toContainEqual(['select', ['id', { count: 'exact', head: true }]]);
        expect(calls).toContainEqual(['eq', ['tenant_id', 't1']]);
        expect(calls).toContainEqual(['eq', ['status', 'Pending']]);
        expect(n).toBe(5);
    });

    it('usa los argumentos recibidos (no valores fijos)', async () => {
        result = { count: 3, error: null };
        const n = await orderService.countByStatus('t2', 'Approved');
        expect(calls).toContainEqual(['eq', ['tenant_id', 't2']]);
        expect(calls).toContainEqual(['eq', ['status', 'Approved']]);
        expect(n).toBe(3);
    });

    it('count null -> 0', async () => {
        result = { count: null, error: null };
        expect(await orderService.countByStatus('t1', 'Pending')).toBe(0);
    });

    it('error -> rechaza (convencion del servicio)', async () => {
        const err = new Error('boom');
        result = { count: null, error: err };
        await expect(orderService.countByStatus('t1', 'Pending')).rejects.toBe(err);
    });
});
