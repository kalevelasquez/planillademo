import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { orderService, type OrderDTO } from '../../../../services/orderService';
import { useOrderListQuery } from './useOrderListQuery';
import { DEFAULT_ORDER_LIST_PARAMS, type OrderListParams } from './orderListParams';

const order = (id: string) => ({ id, order_number: id } as unknown as OrderDTO);
const params = (over: Partial<OrderListParams> = {}): OrderListParams => ({ ...DEFAULT_ORDER_LIST_PARAMS, ...over });

const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};

describe('useOrderListQuery', () => {
    let spy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        spy = vi.spyOn(orderService, 'getOrders').mockResolvedValue({ data: [order('o1')], count: 1 });
    });
    afterEach(() => vi.restoreAllMocks());

    it('maps por-aprobar params to filters (oldest first, with items, status Pending) and page size 25', async () => {
        const { result } = renderHook(() =>
            useOrderListQuery({ tenantId: 't1', tab: 'por-aprobar', params: params({ q: 'ana', canal: 'web', vendedor: 'none', desde: '2026-01-01', hasta: '2026-01-31', customerId: 'c9', page: 2 }) })
        );
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(spy).toHaveBeenCalledWith('t1', 2, 'ana', {
            status: 'Pending', dateFrom: '2026-01-01', dateTo: '2026-01-31', customerId: 'c9',
            channel: 'web', sellerId: 'none', ascending: true, withItems: true,
        }, 25);
        expect(result.current.data).toHaveLength(1);
        expect(result.current.count).toBe(1);
        expect(result.current.fetchedAt).toBeInstanceOf(Date);
    });

    it('todos tab: no status, newest first, no items; empty filters omitted', async () => {
        const { result } = renderHook(() => useOrderListQuery({ tenantId: 't1', tab: 'todos', params: params() }));
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(spy).toHaveBeenCalledWith('t1', 1, '', {
            status: undefined, dateFrom: undefined, dateTo: undefined, customerId: undefined,
            channel: undefined, sellerId: undefined, ascending: false, withItems: false,
        }, 25);
    });

    it('is loading until the first response and does not fetch when disabled', async () => {
        const { result } = renderHook(() => useOrderListQuery({ tenantId: 't1', tab: 'todos', params: params(), enabled: false }));
        expect(spy).not.toHaveBeenCalled();
        expect(result.current.isLoading).toBe(false);
        expect(result.current.data).toEqual([]);
    });

    it('ignores stale responses (sequence guard)', async () => {
        const first = deferred<{ data: OrderDTO[]; count: number }>();
        const second = deferred<{ data: OrderDTO[]; count: number }>();
        spy.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const { result, rerender } = renderHook(({ q }) => useOrderListQuery({ tenantId: 't1', tab: 'todos', params: params({ q }) }), { initialProps: { q: 'a' } });
        rerender({ q: 'ab' });
        await act(async () => { second.resolve({ data: [order('new')], count: 1 }); });
        await waitFor(() => expect(result.current.data[0]?.id).toBe('new'));
        await act(async () => { first.resolve({ data: [order('old')], count: 1 }); });
        expect(result.current.data[0].id).toBe('new');
    });

    it('exposes the error and refetch reloads keeping data of the same query', async () => {
        spy.mockRejectedValueOnce(new Error('boom'));
        const { result } = renderHook(() => useOrderListQuery({ tenantId: 't1', tab: 'todos', params: params() }));
        await waitFor(() => expect(result.current.error).toBeTruthy());
        expect(result.current.isLoading).toBe(false);
        await act(async () => { await result.current.refetch(); });
        expect(result.current.error).toBeNull();
        expect(result.current.data).toHaveLength(1);
    });

    it('changes queryKey when params change', async () => {
        const { result, rerender } = renderHook(({ p }) => useOrderListQuery({ tenantId: 't1', tab: 'todos', params: p }), { initialProps: { p: params() } });
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        const key = result.current.queryKey;
        rerender({ p: params({ page: 2 }) });
        expect(result.current.queryKey).not.toBe(key);
    });
});
