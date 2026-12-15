import { describe, it, expect, vi, beforeEach } from 'vitest';

// Builder encadenable que registra cada operacion; cada `await`/maybeSingle consume el siguiente resultado.
const dbQueue: Array<{ data?: unknown; error?: unknown; count?: number | null }> = [];
const dbCalls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];

const makeBuilder = (table: string) => {
    const ops: Array<[string, unknown[]]> = [];
    dbCalls.push({ table, ops });
    const builder: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'ilike', 'order', 'limit', 'range']) {
        builder[m] = (...args: unknown[]) => { ops.push([m, args]); return builder; };
    }
    builder.maybeSingle = () => { ops.push(['maybeSingle', []]); return Promise.resolve(dbQueue.shift() ?? { data: null, error: null }); };
    builder.then = (resolve: (v: unknown) => void) => resolve(dbQueue.shift() ?? { data: [], error: null, count: 0 });
    return builder;
};

vi.mock('./authService', () => ({
    supabase: { from: (table: string) => makeBuilder(table), storage: { from: vi.fn() }, auth: { getUser: vi.fn() } },
}));
vi.mock('../utils/logger', () => ({ Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { productService, INITIAL_FILTERS } from './productService';

const productsCall = () => dbCalls.find(c => c.table === 'products')!;
const opsNamed = (call: { ops: Array<[string, unknown[]]> }, name: string) => call.ops.filter(([n]) => n === name).map(([, a]) => a);
const tablesCalled = () => dbCalls.map(c => c.table);

beforeEach(() => {
    dbQueue.length = 0;
    dbCalls.length = 0;
});

describe('productService.getProducts — default behavior (catalog / import / export callers)', () => {
    it('keeps shipment_number DESC then created_at DESC and no extra clauses', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, '', 20, 'active');
        const call = productsCall();
        expect(opsNamed(call, 'order')).toEqual([
            ['shipment_number', { ascending: false }],
            ['created_at', { ascending: false }],
        ]);
        expect(opsNamed(call, 'eq')).toEqual([['status', 'active']]);
        expect(opsNamed(call, 'or')).toEqual([]);
        expect(opsNamed(call, 'range')).toEqual([[0, 19]]);
    });

    it('excludeHistorical still pre-fetches the latest import and filters unavailable lots (no options)', async () => {
        dbQueue.push({ data: { id: 'imp-1' }, error: null }); // inventory_imports
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, '', 20, ['active', 'incomplete', 'unavailable'], INITIAL_FILTERS, true);
        expect(tablesCalled()).toEqual(['inventory_imports', 'products']);
        expect(opsNamed(productsCall(), 'or')).toEqual([['status.neq.unavailable,last_import_id.eq.imp-1']]);
    });

    it('search does not include sku_sintetico unless searchSku is requested', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, 'lim', 20, 'active');
        const [[clause]] = opsNamed(productsCall(), 'or') as [[string]];
        expect(clause).not.toContain('sku_sintetico');
        expect(clause).toContain('name.ilike.%lim%');
    });

    it('filters.category still resolves the name with ilike pre-fetch', async () => {
        dbQueue.push({ data: { id: 'cat-9' }, error: null }); // product_categories
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, '', 20, 'active', { ...INITIAL_FILTERS, category: 'Citricos' });
        expect(tablesCalled()).toEqual(['products', 'product_categories']);
        expect(opsNamed(productsCall(), 'eq')).toContainEqual(['category_id', 'cat-9']);
    });
});

describe('productService.getProducts — options.sort', () => {
    it('menos-stock: available_quantity ASC, id ASC (no shipment_number order)', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(2, '', 25, 'active', INITIAL_FILTERS, false, { sort: 'menos-stock' });
        const call = productsCall();
        expect(opsNamed(call, 'order')).toEqual([
            ['available_quantity', { ascending: true }],
            ['id', { ascending: true }],
        ]);
        expect(opsNamed(call, 'range')).toEqual([[25, 49]]);
    });

    it('mas-dias: entry_date ASC NULLS LAST, created_at ASC, id ASC', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, '', 25, 'active', INITIAL_FILTERS, false, { sort: 'mas-dias' });
        expect(opsNamed(productsCall(), 'order')).toEqual([
            ['entry_date', { ascending: true, nullsFirst: false }],
            ['created_at', { ascending: true }],
            ['id', { ascending: true }],
        ]);
    });

    it('reciente: entry_date DESC NULLS LAST, created_at DESC, id ASC', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, '', 25, 'active', INITIAL_FILTERS, false, { sort: 'reciente' });
        expect(opsNamed(productsCall(), 'order')).toEqual([
            ['entry_date', { ascending: false, nullsFirst: false }],
            ['created_at', { ascending: false }],
            ['id', { ascending: true }],
        ]);
    });

    it('options without sort keeps the legacy order', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, '', 25, 'active', INITIAL_FILTERS, false, { searchSku: true });
        expect(opsNamed(productsCall(), 'order')[0]).toEqual(['shipment_number', { ascending: false }]);
    });
});

describe('productService.getProducts — options.categoryId / searchSku', () => {
    it('categoryId filters by id and skips the name pre-fetch (even if filters.category is set)', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, '', 25, 'active', { ...INITIAL_FILTERS, category: 'Ignorada' }, false, { categoryId: 'cat-3' });
        expect(tablesCalled()).toEqual(['products']);
        expect(opsNamed(productsCall(), 'eq')).toContainEqual(['category_id', 'cat-3']);
        expect(opsNamed(productsCall(), 'ilike')).toEqual([]);
    });

    it('searchSku adds sku_sintetico to every word clause', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, 'L-2041 lim', 25, 'active', INITIAL_FILTERS, false, { searchSku: true });
        const [[clause]] = opsNamed(productsCall(), 'or') as [[string]];
        expect(clause).toContain('sku_sintetico.ilike.%L-2041%');
        expect(clause).toContain('sku_sintetico.ilike.%lim%');
        expect(clause.match(/sku_sintetico/g)).toHaveLength(2);
    });
});

describe('productService.getProducts — options.status (Dados de baja)', () => {
    it("status 'unavailable' overrides the status arg, bypasses excludeHistorical and skips the imports pre-fetch", async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, '', 25, ['active', 'incomplete', 'unavailable'], INITIAL_FILTERS, true, { status: 'unavailable' });
        expect(tablesCalled()).toEqual(['products']);
        const call = productsCall();
        expect(opsNamed(call, 'eq')).toContainEqual(['status', 'unavailable']);
        expect(opsNamed(call, 'in')).toEqual([]);
        expect(opsNamed(call, 'or')).toEqual([]);
    });

    it('other options still apply together with status', async () => {
        dbQueue.push({ data: [], error: null, count: 0 });
        await productService.getProducts(1, 'x', 25, null, INITIAL_FILTERS, true, { status: 'unavailable', sort: 'reciente', categoryId: 'c1' });
        const call = productsCall();
        expect(opsNamed(call, 'eq')).toContainEqual(['category_id', 'c1']);
        expect(opsNamed(call, 'order')[0]).toEqual(['entry_date', { ascending: false, nullsFirst: false }]);
    });
});

describe('productService.getInventorySummary', () => {
    const rows = (n: number, prefix = 'p') =>
        Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, status: 'active', available_quantity: 1, price: 1, entry_date: null, category_id: null }));

    it('selects minimal columns for active+incomplete ordered by id', async () => {
        dbQueue.push({ data: rows(2), error: null });
        const out = await productService.getInventorySummary();
        expect(out).toHaveLength(2);
        const call = productsCall();
        expect(opsNamed(call, 'select')).toEqual([['id,status,available_quantity,price,entry_date,category_id']]);
        expect(opsNamed(call, 'in')).toEqual([['status', ['active', 'incomplete']]]);
        expect(opsNamed(call, 'order')).toEqual([['id', { ascending: true }]]);
        expect(opsNamed(call, 'range')).toEqual([[0, 999]]);
    });

    it('chunks past the PostgREST 1000-row cap: 1000, 1000, 3', async () => {
        dbQueue.push({ data: rows(1000, 'a'), error: null });
        dbQueue.push({ data: rows(1000, 'b'), error: null });
        dbQueue.push({ data: rows(3, 'c'), error: null });
        const out = await productService.getInventorySummary();
        expect(out).toHaveLength(2003);
        const productCalls = dbCalls.filter(c => c.table === 'products');
        expect(productCalls).toHaveLength(3);
        expect(productCalls.map(c => opsNamed(c, 'range')[0])).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    });

    it('stops after one request when the first chunk is smaller than 1000', async () => {
        dbQueue.push({ data: rows(999), error: null });
        await productService.getInventorySummary();
        expect(dbCalls.filter(c => c.table === 'products')).toHaveLength(1);
    });

    it('returns an empty list for an empty inventory', async () => {
        dbQueue.push({ data: [], error: null });
        expect(await productService.getInventorySummary()).toEqual([]);
    });

    it('throws on a Supabase error', async () => {
        dbQueue.push({ data: null, error: new Error('boom') });
        await expect(productService.getInventorySummary()).rejects.toThrow('boom');
    });
});
