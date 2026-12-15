import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { productService, INITIAL_FILTERS, type Product } from '../../../../services/productService';
import { useProductListQuery } from './useProductListQuery';
import { DEFAULT_PRODUCT_LIST_PARAMS, PRODUCT_CAT_DADOS_DE_BAJA, type ProductListParams } from './productListParams';

const product = (id: string, over: Partial<Product> = {}) =>
    ({ id, name: id, status: 'active', available_quantity: 10, price: 1, ...over } as unknown as Product);
const params = (over: Partial<ProductListParams> = {}): ProductListParams => ({ ...DEFAULT_PRODUCT_LIST_PARAMS, ...over });

const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};

describe('useProductListQuery', () => {
    let spy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        spy = vi.spyOn(productService, 'getProducts').mockResolvedValue({ data: [product('p1'), product('p2')], count: 2 });
    });
    afterEach(() => vi.restoreAllMocks());

    it('calls getProducts with page size 25, the three statuses, excludeHistorical and server sort + sku search', async () => {
        const { result } = renderHook(() =>
            useProductListQuery({ tenantId: 't1', params: params({ q: 'lim', orden: 'mas-dias', page: 2 }) }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(spy).toHaveBeenCalledWith(
            2, 'lim', 25, ['active', 'incomplete', 'unavailable'], INITIAL_FILTERS, true,
            { sort: 'mas-dias', searchSku: true, categoryId: undefined, status: undefined },
        );
        expect(result.current.data).toHaveLength(2);
        expect(result.current.count).toBe(2);
    });

    it('maps cat to options.categoryId', async () => {
        const { result } = renderHook(() => useProductListQuery({ tenantId: 't1', params: params({ cat: 'cat-3' }) }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(spy.mock.calls[0][6]).toEqual({ sort: 'menos-stock', searchSku: true, categoryId: 'cat-3', status: undefined });
    });

    it('maps the Dados de baja chip to options.status=unavailable (no categoryId)', async () => {
        const { result } = renderHook(() =>
            useProductListQuery({ tenantId: 't1', params: params({ cat: PRODUCT_CAT_DADOS_DE_BAJA }) }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(spy.mock.calls[0][6]).toEqual({ sort: 'menos-stock', searchSku: true, categoryId: undefined, status: 'unavailable' });
    });

    it('does not fetch when disabled or without tenant', () => {
        const { result } = renderHook(() => useProductListQuery({ tenantId: 't1', params: params(), enabled: false }));
        expect(spy).not.toHaveBeenCalled();
        expect(result.current.isLoading).toBe(false);
        renderHook(() => useProductListQuery({ tenantId: '', params: params() }));
        expect(spy).not.toHaveBeenCalled();
    });

    it('is loading until the response and derives loading again when the query key changes (keyed result)', async () => {
        const second = deferred<{ data: Product[]; count: number }>();
        const { result, rerender } = renderHook(({ page }) => useProductListQuery({ tenantId: 't1', params: params({ page }) }), { initialProps: { page: 1 } });
        expect(result.current.isLoading).toBe(true);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        spy.mockReturnValueOnce(second.promise);
        rerender({ page: 2 });
        expect(result.current.isLoading).toBe(true);
        expect(result.current.data).toEqual([]);
        await act(async () => { second.resolve({ data: [product('p9')], count: 30 }); });
        await waitFor(() => expect(result.current.data[0]?.id).toBe('p9'));
        expect(result.current.count).toBe(30);
    });

    it('ignores stale responses (sequence guard)', async () => {
        const first = deferred<{ data: Product[]; count: number }>();
        const second = deferred<{ data: Product[]; count: number }>();
        spy.mockReset();
        spy.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const { result, rerender } = renderHook(({ q }) => useProductListQuery({ tenantId: 't1', params: params({ q }) }), { initialProps: { q: 'a' } });
        rerender({ q: 'ab' });
        await act(async () => { second.resolve({ data: [product('new')], count: 1 }); });
        await waitFor(() => expect(result.current.data[0]?.id).toBe('new'));
        await act(async () => { first.resolve({ data: [product('old')], count: 1 }); });
        expect(result.current.data[0].id).toBe('new');
    });

    it('exposes the error and an empty list when the service rejects', async () => {
        spy.mockRejectedValueOnce(new Error('boom'));
        const { result } = renderHook(() => useProductListQuery({ tenantId: 't1', params: params() }));
        await waitFor(() => expect(result.current.error).toBeTruthy());
        expect(result.current.isLoading).toBe(false);
        expect(result.current.data).toEqual([]);
    });

    it('patchRow updates one row in place without calling the service again', async () => {
        const { result } = renderHook(() => useProductListQuery({ tenantId: 't1', params: params() }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        spy.mockClear();
        act(() => { result.current.patchRow('p2', { status: 'unavailable', available_quantity: 3 }); });
        expect(result.current.data.map(p => [p.id, p.status, p.available_quantity])).toEqual([
            ['p1', 'active', 10], ['p2', 'unavailable', 3],
        ]);
        expect(result.current.count).toBe(2);
        expect(spy).not.toHaveBeenCalled();
    });

    it('patchRows applies a mapper over all rows (group image)', async () => {
        const { result } = renderHook(() => useProductListQuery({ tenantId: 't1', params: params() }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        act(() => { result.current.patchRows(rows => rows.map(r => ({ ...r, image_url: 'u' }))); });
        expect(result.current.data.every(p => p.image_url === 'u')).toBe(true);
    });

    it('refetch reloads the current query', async () => {
        const { result } = renderHook(() => useProductListQuery({ tenantId: 't1', params: params() }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        spy.mockResolvedValueOnce({ data: [product('fresh')], count: 1 });
        await act(async () => { await result.current.refetch(); });
        expect(result.current.data.map(p => p.id)).toEqual(['fresh']);
        expect(spy).toHaveBeenCalledTimes(2);
    });
});
