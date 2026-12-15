import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { orderService, WebOrderError } from '../../../../services/orderService';
import { useAssignSeller } from './useAssignSeller';

const item = (id: string, ok: boolean, code: string | null = null) => ({ id, ok, code, orderNumber: id.toUpperCase() });

describe('useAssignSeller', () => {
    afterEach(() => vi.restoreAllMocks());

    it('calls assignSeller once with ids + seller, exposes the summary and calls onFinished', async () => {
        const assign = vi.spyOn(orderService, 'assignSeller').mockResolvedValue([item('a', true), item('b', false, 'WA001')]);
        const onFinished = vi.fn();
        const { result } = renderHook(() => useAssignSeller({ onFinished }));
        await act(async () => { await result.current.run(['a', 'b'], 's1'); });
        expect(assign).toHaveBeenCalledTimes(1);
        expect(assign).toHaveBeenCalledWith(['a', 'b'], 's1');
        expect(result.current.summary).toMatchObject({ total: 2, succeeded: 1, allOk: false });
        expect(result.current.summary?.failed.map(f => f.id)).toEqual(['b']);
        expect(result.current.isRunning).toBe(false);
        expect(result.current.error).toBeNull();
        expect(onFinished).toHaveBeenCalledTimes(1);
    });

    it('is running while the call is in flight', async () => {
        let release!: () => void;
        vi.spyOn(orderService, 'assignSeller').mockImplementation(() => new Promise(res => { release = () => res([item('a', true)]); }));
        const { result } = renderHook(() => useAssignSeller({}));
        let promise!: Promise<void>;
        act(() => { promise = result.current.run(['a'], 's1'); });
        await waitFor(() => expect(result.current.isRunning).toBe(true));
        await act(async () => { release(); await promise; });
        expect(result.current.isRunning).toBe(false);
        expect(result.current.summary?.allOk).toBe(true);
    });

    it('ignores a second run while one is in flight', async () => {
        let release!: () => void;
        const assign = vi.spyOn(orderService, 'assignSeller').mockImplementation(() => new Promise(res => { release = () => res([item('a', true)]); }));
        const { result } = renderHook(() => useAssignSeller({}));
        let promise!: Promise<void>;
        act(() => { promise = result.current.run(['a'], 's1'); });
        await act(async () => { await result.current.run(['a'], 's1'); });
        expect(assign).toHaveBeenCalledTimes(1);
        await act(async () => { release(); await promise; });
    });

    it('whole-call error: exposes the WebOrderError, no summary, no refresh', async () => {
        vi.spyOn(orderService, 'assignSeller').mockRejectedValue(new WebOrderError('invalid_seller', 'orders.web.errors.invalid_seller'));
        const onFinished = vi.fn();
        const { result } = renderHook(() => useAssignSeller({ onFinished }));
        await act(async () => { await result.current.run(['a'], 's1'); });
        expect(result.current.error?.i18nKey).toBe('orders.web.errors.invalid_seller');
        expect(result.current.summary).toBeNull();
        expect(result.current.isRunning).toBe(false);
        expect(onFinished).not.toHaveBeenCalled();
    });

    it('unknown thrown errors become a generic error; reset clears state', async () => {
        vi.spyOn(orderService, 'assignSeller').mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useAssignSeller({}));
        await act(async () => { await result.current.run(['a'], 's1'); });
        expect(result.current.error?.i18nKey).toBe('orders.web.errors.generic');
        act(() => result.current.reset());
        expect(result.current.error).toBeNull();
        expect(result.current.summary).toBeNull();
    });
});
