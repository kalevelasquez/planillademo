import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { orderService, WebOrderError } from '../../../../services/orderService';
import { useBulkApprove } from './useBulkApprove';

const o = (id: string, created: string, origin: string | null = 'web') => ({ id, order_number: id.toUpperCase(), created_at: created, origin });

describe('useBulkApprove', () => {
    afterEach(() => vi.restoreAllMocks());

    it('approves oldest-first via approveWebOrder, exposes the result and calls onFinished', async () => {
        const approve = vi.spyOn(orderService, 'approveWebOrder').mockImplementation(async id => {
            if (id === 'b') throw new WebOrderError('insufficient_stock', 'orders.web.insufficientStock', 'detalle');
            return id;
        });
        const onFinished = vi.fn();
        const { result } = renderHook(() => useBulkApprove({ onFinished }));
        await act(async () => {
            await result.current.run([o('c', '2026-01-03T00:00:00Z'), o('a', '2026-01-01T00:00:00Z'), o('b', '2026-01-02T00:00:00Z')]);
        });
        expect(approve.mock.calls.map(c => c[0])).toEqual(['a', 'b', 'c']);
        expect(result.current.result?.approved.map(r => r.id)).toEqual(['a', 'c']);
        expect(result.current.result?.failed.map(f => f.ref.id)).toEqual(['b']);
        expect(result.current.isRunning).toBe(false);
        expect(onFinished).toHaveBeenCalledTimes(1);
    });

    it('tracks progress while running and dismissResult clears the result', async () => {
        let release!: () => void;
        vi.spyOn(orderService, 'approveWebOrder').mockImplementation(() => new Promise(res => { release = () => res('x'); }));
        const { result } = renderHook(() => useBulkApprove({}));
        let promise!: Promise<void>;
        act(() => { promise = result.current.run([o('a', '2026-01-01T00:00:00Z')]); });
        await waitFor(() => expect(result.current.isRunning).toBe(true));
        await act(async () => { release(); await promise; });
        expect(result.current.progress).toEqual({ done: 1, total: 1 });
        expect(result.current.result?.approved).toHaveLength(1);
        act(() => result.current.dismissResult());
        expect(result.current.result).toBeNull();
    });

    it('abort stops between orders and marks aborted', async () => {
        const resolvers: (() => void)[] = [];
        const approve = vi.spyOn(orderService, 'approveWebOrder').mockImplementation(() => new Promise(res => { resolvers.push(() => res('x')); }));
        const { result } = renderHook(() => useBulkApprove({}));
        let promise!: Promise<void>;
        act(() => { promise = result.current.run([o('a', '2026-01-01T00:00:00Z'), o('b', '2026-01-02T00:00:00Z')]); });
        await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
        act(() => result.current.abort());
        await act(async () => { resolvers[0](); await promise; });
        expect(approve).toHaveBeenCalledTimes(1);
        expect(result.current.result?.aborted).toBe(true);
        expect(result.current.result?.approved.map(r => r.id)).toEqual(['a']);
    });

    it('legacy internal orders are reported without calling the RPC', async () => {
        const approve = vi.spyOn(orderService, 'approveWebOrder').mockResolvedValue('x');
        const { result } = renderHook(() => useBulkApprove({}));
        await act(async () => { await result.current.run([o('a', '2026-01-01T00:00:00Z', 'interno')]); });
        expect(approve).not.toHaveBeenCalled();
        expect(result.current.result?.failed[0].notApprovable).toBe(true);
    });
});
