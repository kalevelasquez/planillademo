import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { productService, type InventorySummaryRow, type ProductCategory } from '../../../../services/productService';
import { useInventorySummary } from './useInventorySummary';

const row = (id: string, over: Partial<InventorySummaryRow> = {}): InventorySummaryRow => ({
    id, status: 'active', available_quantity: 10, price: 2, entry_date: null, category_id: 'c1', ...over,
});
const cat = (id: string, name: string): ProductCategory => ({ id, tenant_id: 't1', name });

describe('useInventorySummary', () => {
    let summarySpy: ReturnType<typeof vi.spyOn>;
    let catSpy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        summarySpy = vi.spyOn(productService, 'getInventorySummary').mockResolvedValue([
            row('a', { available_quantity: 50 }), row('b', { category_id: 'c2', available_quantity: 20 }),
        ]);
        catSpy = vi.spyOn(productService, 'getCategories').mockResolvedValue([cat('c1', 'Citricos'), cat('c2', 'Frutas')]);
    });
    afterEach(() => vi.restoreAllMocks());

    it('loads summary + categories in parallel and derives kpis, counts and max', async () => {
        const { result } = renderHook(() => useInventorySummary({ tenantId: 't1' }));
        expect(result.current.isLoading).toBe(true);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(summarySpy).toHaveBeenCalledTimes(1);
        expect(catSpy).toHaveBeenCalledTimes(1);
        expect(result.current.kpis).toMatchObject({ stockTotal: 70, lotCount: 2, value: 140 });
        expect(result.current.countsByCategory).toEqual({ c1: 1, c2: 1 });
        expect(result.current.maxStock).toBe(50);
        expect(result.current.categories.map(c => c.name)).toEqual(['Citricos', 'Frutas']);
    });

    it('has zeroed KPIs before the first response and does not fetch without tenant', () => {
        const { result } = renderHook(() => useInventorySummary({ tenantId: '' }));
        expect(summarySpy).not.toHaveBeenCalled();
        expect(result.current.isLoading).toBe(false);
        expect(result.current.kpis).toEqual({ stockTotal: 0, lotCount: 0, value: 0, lowStock: 0, aged: 0 });
        expect(result.current.categories).toEqual([]);
    });

    it('refetch recomputes from fresh data', async () => {
        const { result } = renderHook(() => useInventorySummary({ tenantId: 't1' }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        summarySpy.mockResolvedValueOnce([row('a', { available_quantity: 5 })]);
        await act(async () => { await result.current.refetch(); });
        expect(result.current.kpis.stockTotal).toBe(5);
        expect(result.current.maxStock).toBe(5);
        expect(summarySpy).toHaveBeenCalledTimes(2);
    });

    it('keeps previous values while refetching (no flash of zeroes)', async () => {
        const { result } = renderHook(() => useInventorySummary({ tenantId: 't1' }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        let release!: (v: InventorySummaryRow[]) => void;
        summarySpy.mockReturnValueOnce(new Promise<InventorySummaryRow[]>(r => { release = r; }));
        let pending!: Promise<void>;
        act(() => { pending = result.current.refetch(); });
        expect(result.current.kpis.stockTotal).toBe(70);
        await act(async () => { release([]); await pending; });
        expect(result.current.kpis.stockTotal).toBe(0);
    });

    it('ignores stale responses (sequence guard on overlapping refetches)', async () => {
        const { result } = renderHook(() => useInventorySummary({ tenantId: 't1' }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        let releaseOld!: (v: InventorySummaryRow[]) => void;
        summarySpy.mockReturnValueOnce(new Promise<InventorySummaryRow[]>(r => { releaseOld = r; }));
        summarySpy.mockResolvedValueOnce([row('n', { available_quantity: 7 })]);
        let p1!: Promise<void>; let p2!: Promise<void>;
        act(() => { p1 = result.current.refetch(); p2 = result.current.refetch(); });
        await act(async () => { await p2; });
        await act(async () => { releaseOld([row('o', { available_quantity: 999 })]); await p1; });
        expect(result.current.kpis.stockTotal).toBe(7);
    });

    it('exposes the error when a request fails and keeps zeroed data', async () => {
        summarySpy.mockRejectedValueOnce(new Error('boom'));
        const { result } = renderHook(() => useInventorySummary({ tenantId: 't1' }));
        await waitFor(() => expect(result.current.error).toBeTruthy());
        expect(result.current.isLoading).toBe(false);
        expect(result.current.kpis.lotCount).toBe(0);
    });
});
