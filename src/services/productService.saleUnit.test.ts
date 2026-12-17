import { describe, it, expect, vi, beforeEach } from 'vitest';

type Result = { data?: unknown; error?: unknown };
type Op = [string, unknown[]];

const state: { queue: Result[]; calls: Array<{ table: string; ops: Op[] }> } = { queue: [], calls: [] };

const makeBuilder = (table: string) => {
    const entry = { table, ops: [] as Op[] };
    state.calls.push(entry);
    const result = state.queue.shift() ?? { data: null, error: null };
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'update', 'insert', 'upsert']) {
        b[m] = (...args: unknown[]) => { entry.ops.push([m, args]); return b; };
    }
    b.maybeSingle = () => Promise.resolve(result);
    b.single = () => Promise.resolve(result);
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
    return b;
};

vi.mock('./authService', () => ({ supabase: { from: (t: string) => makeBuilder(t) } }));
vi.mock('./storageService', () => ({
    storageService: {},
    validateProductImage: vi.fn(),
    ProductImageError: class extends Error {},
}));
vi.mock('../utils/logger', () => ({ Logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { productService } from './productService';

const opsOf = (i: number, name: string) => state.calls[i].ops.filter(([m]) => m === name);

describe('productService.createManualProduct - sale_unit', () => {
    const base = {
        tenant_id: 't1', name: 'Mango', caliber: '12', brand: 'B', quality: 'A', category: 'Frutas',
        shipment_number: 'E1', available_quantity: 5, price: 2,
    };

    beforeEach(() => {
        state.calls = [];
        state.queue = [{ data: null }, { error: null }, { data: { id: 'cat1' }, error: null }, { data: { id: 'p1' }, error: null }];
    });

    it('Create with default: sale_unit null is stored (use the tenant default)', async () => {
        const r = await productService.createManualProduct({ ...base, sale_unit: null });
        expect(r).toEqual({ isDuplicate: false, productId: 'p1' });
        const insert = opsOf(3, 'insert')[0][1][0] as Record<string, unknown>;
        expect(insert).toHaveProperty('sale_unit', null);
    });

    it('Create with another unit: the unit code is stored', async () => {
        await productService.createManualProduct({ ...base, sale_unit: 'libra' });
        const insert = opsOf(3, 'insert')[0][1][0] as Record<string, unknown>;
        expect(insert.sale_unit).toBe('libra');
    });

    it('omitting sale_unit stores null (callers without the field keep working)', async () => {
        await productService.createManualProduct(base);
        const insert = opsOf(3, 'insert')[0][1][0] as Record<string, unknown>;
        expect(insert.sale_unit).toBeNull();
    });
});

describe('productService.updateSaleUnit - group update', () => {
    const target = { id: 'p1', tenant_id: 't1', name: 'Manzana', caliber: '100S', quality: 'PRIMERA' };

    beforeEach(() => {
        state.calls = [];
        state.queue = [
            {
                data: [
                    { id: 'p1', name: 'Manzana', caliber: '100S', quality: 'PRIMERA', image_url: null },
                    { id: 'p2', name: '  MANZANA ', caliber: '100S', quality: 'PRIMERA', image_url: null },
                    { id: 'p3', name: 'Pera', caliber: '100S', quality: 'PRIMERA', image_url: null },
                ],
                error: null,
            },
            { data: [{ id: 'p1' }, { id: 'p2' }], error: null },
        ];
    });

    it('Edit applies to all lots: filters by tenant + caliber + quality, matches name case/trim-insensitively', async () => {
        await productService.updateSaleUnit(target, 'saco');
        expect(opsOf(0, 'eq')).toEqual([
            ['eq', ['tenant_id', 't1']],
            ['eq', ['caliber', '100S']],
            ['eq', ['quality', 'PRIMERA']],
        ]);
        expect(opsOf(1, 'update')[0][1][0]).toEqual({ sale_unit: 'saco' });
        expect(opsOf(1, 'in')[0][1]).toEqual(['id', ['p1', 'p2']]);
    });

    it('null clears the override (use default)', async () => {
        await productService.updateSaleUnit(target, null);
        expect(opsOf(1, 'update')[0][1][0]).toEqual({ sale_unit: null });
    });

    it('throws when the update fails', async () => {
        state.queue[1] = { data: null, error: { message: 'rls' } };
        await expect(productService.updateSaleUnit(target, 'caja')).rejects.toBeTruthy();
    });

    it('throws when no row was updated (RLS filtered everything)', async () => {
        state.queue[1] = { data: [], error: null };
        await expect(productService.updateSaleUnit(target, 'caja')).rejects.toBeTruthy();
    });
});
