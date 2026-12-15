import { describe, it, expect, vi, beforeEach } from 'vitest';

type Result = { data?: unknown; error?: unknown; count?: number | null };
const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
const queue: Result[] = [];

vi.mock('./authService', () => ({
    supabase: {
        from: (table: string) => {
            const ops: Array<[string, unknown[]]> = [];
            calls.push({ table, ops });
            const b: Record<string, unknown> = {};
            for (const m of ['select', 'in', 'gt', 'lt', 'order', 'limit']) {
                b[m] = (...args: unknown[]) => { ops.push([m, args]); return b; };
            }
            b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
                Promise.resolve(queue.shift() ?? { data: [], error: null, count: 0 }).then(resolve, reject);
            return b;
        },
        storage: { from: vi.fn() },
        auth: { getUser: vi.fn() },
    },
}));
vi.mock('../utils/logger', () => ({ Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { productService } from './productService';

const ops = (name: string) => calls[0].ops.filter(([n]) => n === name).map(([, a]) => a);

beforeEach(() => { calls.length = 0; queue.length = 0; });

describe('productService.getLowStockSummary', () => {
    it('active|incomplete, 0 < stock < umbral, orden por stock e id, count exact + limit (1 request)', async () => {
        queue.push({ data: [{ id: 'p1', name: 'Mango' }, { id: 'p2', name: 'Papaya' }], count: 5, error: null });
        const r = await productService.getLowStockSummary(2);
        expect(calls).toHaveLength(1);
        expect(calls[0].table).toBe('products');
        expect(ops('select')).toEqual([['id,name', { count: 'exact' }]]);
        expect(ops('in')).toEqual([['status', ['active', 'incomplete']]]);
        expect(ops('gt')).toEqual([['available_quantity', 0]]);
        expect(ops('lt')).toEqual([['available_quantity', 40]]);
        expect(ops('order')).toEqual([['available_quantity', { ascending: true }], ['id', { ascending: true }]]);
        expect(ops('limit')).toEqual([[2]]);
        expect(r).toEqual({ count: 5, names: ['Mango', 'Papaya'] });
    });
    it('respeta el limite recibido y count null -> 0', async () => {
        queue.push({ data: [], count: null, error: null });
        expect(await productService.getLowStockSummary(3)).toEqual({ count: 0, names: [] });
        expect(ops('limit')).toEqual([[3]]);
    });
    it('error -> rechaza', async () => {
        const err = new Error('x');
        queue.push({ data: null, count: null, error: err });
        await expect(productService.getLowStockSummary(2)).rejects.toBe(err);
    });
});

describe('productService.getOldestLots', () => {
    it('en vigor con stock, entry_date asc nulls al final, desempates y limite', async () => {
        const rows = [{ id: 'a', name: 'Mango', caliber: '12', quality: 'A', image_url: null, available_quantity: 10, entry_date: '2026-11-01' }];
        queue.push({ data: rows, error: null });
        const r = await productService.getOldestLots(4);
        expect(ops('select')).toEqual([['id,name,caliber,quality,image_url,available_quantity,entry_date']]);
        expect(ops('in')).toEqual([['status', ['active', 'incomplete']]]);
        expect(ops('gt')).toEqual([['available_quantity', 0]]);
        expect(ops('order')).toEqual([
            ['entry_date', { ascending: true, nullsFirst: false }],
            ['created_at', { ascending: true }],
            ['id', { ascending: true }],
        ]);
        expect(ops('limit')).toEqual([[4]]);
        expect(r).toEqual(rows);
    });
    it('limite parametrico y data null -> []', async () => {
        queue.push({ data: null, error: null });
        expect(await productService.getOldestLots(2)).toEqual([]);
        expect(ops('limit')).toEqual([[2]]);
    });
    it('error -> rechaza', async () => {
        const err = new Error('x');
        queue.push({ data: null, error: err });
        await expect(productService.getOldestLots(4)).rejects.toBe(err);
    });
});
