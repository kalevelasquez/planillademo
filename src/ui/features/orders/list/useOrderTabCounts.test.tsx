import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { orderService, type OrderTabCounts } from '../../../../services/orderService';
import { useOrderTabCounts } from './useOrderTabCounts';

const COUNTS: OrderTabCounts = {
    'por-aprobar': 3, borrador: 1, aprobado: 2, 'en-preparacion': 0, entregado: 9, cancelado: 4, todos: 19,
};

describe('useOrderTabCounts', () => {
    afterEach(() => vi.restoreAllMocks());

    it('loads global counts on mount', async () => {
        const spy = vi.spyOn(orderService, 'countTabCounts').mockResolvedValue(COUNTS);
        const { result } = renderHook(() => useOrderTabCounts('t1'));
        expect(result.current.counts).toBeNull();
        await waitFor(() => expect(result.current.counts).toEqual(COUNTS));
        expect(spy).toHaveBeenCalledWith('t1');
    });

    it('refresh reloads counts', async () => {
        const spy = vi.spyOn(orderService, 'countTabCounts').mockResolvedValue(COUNTS);
        const { result } = renderHook(() => useOrderTabCounts('t1'));
        await waitFor(() => expect(result.current.counts).not.toBeNull());
        spy.mockResolvedValue({ ...COUNTS, 'por-aprobar': 2 });
        await act(async () => { await result.current.refresh(); });
        expect(result.current.counts?.['por-aprobar']).toBe(2);
        expect(spy).toHaveBeenCalledTimes(2);
    });

    it('does not fetch without tenant and keeps previous counts on error', async () => {
        const spy = vi.spyOn(orderService, 'countTabCounts').mockResolvedValue(COUNTS);
        const { result: empty } = renderHook(() => useOrderTabCounts(''));
        expect(spy).not.toHaveBeenCalled();
        expect(empty.current.counts).toBeNull();

        const { result } = renderHook(() => useOrderTabCounts('t1'));
        await waitFor(() => expect(result.current.counts).not.toBeNull());
        spy.mockRejectedValueOnce(new Error('x'));
        await act(async () => { await result.current.refresh(); });
        expect(result.current.counts).toEqual(COUNTS);
    });
});
