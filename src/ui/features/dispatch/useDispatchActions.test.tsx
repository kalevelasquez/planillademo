import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { i18nMock } from './dispatchTestUtils';

const mocks = vi.hoisted(() => ({
    toast: vi.fn(),
    start: vi.fn(),
    complete: vi.fn(),
    cancel: vi.fn(),
}));

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../utils/logger', () => ({ Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../../../services/orderService', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: { startPreparation: mocks.start, completeDelivery: mocks.complete, cancelDispatchOrder: mocks.cancel },
}));

import { DispatchStaleError } from '../../../services/orderService';
import { useDispatchActions } from './useDispatchActions';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.start.mockResolvedValue(undefined);
    mocks.complete.mockResolvedValue(undefined);
    mocks.cancel.mockResolvedValue(undefined);
});

describe('useDispatchActions (slim)', () => {
    it('exposes only the three handlers + isProcessingId (no list state)', () => {
        const { result } = renderHook(() => useDispatchActions());
        expect(Object.keys(result.current).sort()).toEqual([
            'handleCancelOrder', 'handleCompleteDelivery', 'handleStartPreparation', 'isProcessingId',
        ]);
        expect(result.current.isProcessingId).toBeNull();
    });

    it('start: calls the service with (order, actor), resolves true and toasts success', async () => {
        const { result } = renderHook(() => useDispatchActions());
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleStartPreparation('o1', 'u1'); });
        expect(ok).toBe(true);
        expect(mocks.start).toHaveBeenCalledWith('o1', 'u1');
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.success_prep_started', 'success');
        expect(result.current.isProcessingId).toBeNull();
    });

    it('complete delivery: resolves true and toasts success', async () => {
        const { result } = renderHook(() => useDispatchActions());
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleCompleteDelivery('o2'); });
        expect(ok).toBe(true);
        expect(mocks.complete).toHaveBeenCalledWith('o2');
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.success_delivered', 'success');
    });

    it('cancel: resolves true and toasts success', async () => {
        const { result } = renderHook(() => useDispatchActions());
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleCancelOrder('o3'); });
        expect(ok).toBe(true);
        expect(mocks.cancel).toHaveBeenCalledWith('o3');
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.success_cancelled', 'success');
    });

    it('marks the order as processing while the request is in flight', async () => {
        let release: () => void = () => {};
        mocks.start.mockReturnValue(new Promise<void>(resolve => { release = resolve; }));
        const { result } = renderHook(() => useDispatchActions());
        let pending: Promise<boolean> | undefined;
        act(() => { pending = result.current.handleStartPreparation('o1', 'u1'); });
        await waitFor(() => expect(result.current.isProcessingId).toBe('o1'));
        await act(async () => { release(); await pending; });
        expect(result.current.isProcessingId).toBeNull();
    });

    it('stale write: resolves false, warns "changed state" and notifies onStale (to refetch)', async () => {
        mocks.start.mockRejectedValue(new DispatchStaleError());
        const onStale = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleStartPreparation('o1', 'u1'); });
        expect(ok).toBe(false);
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning');
        expect(onStale).toHaveBeenCalledTimes(1);
        expect(mocks.toast).not.toHaveBeenCalledWith('dispatch.success_prep_started', 'success');
    });

    it('stale on confirm delivery also warns and notifies', async () => {
        mocks.complete.mockRejectedValue(new DispatchStaleError());
        const onStale = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        await act(async () => { await result.current.handleCompleteDelivery('o2'); });
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning');
        expect(onStale).toHaveBeenCalled();
    });

    it('stale on cancel (order already delivered/cancelled by someone else) warns and notifies', async () => {
        mocks.cancel.mockRejectedValue(new DispatchStaleError());
        const onStale = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleCancelOrder('o3'); });
        expect(ok).toBe(false);
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning');
        expect(mocks.toast).not.toHaveBeenCalledWith('dispatch.errors.cancel', 'error');
        expect(onStale).toHaveBeenCalledTimes(1);
    });

    it('generic failure: resolves false with an error toast and does NOT call onStale', async () => {
        mocks.cancel.mockRejectedValue(new Error('boom'));
        const onStale = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleCancelOrder('o3'); });
        expect(ok).toBe(false);
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.cancel', 'error');
        expect(onStale).not.toHaveBeenCalled();
        expect(result.current.isProcessingId).toBeNull();
    });

    it('works without options (OrderDetailView usage) on a stale write', async () => {
        mocks.start.mockRejectedValue(new DispatchStaleError());
        const { result } = renderHook(() => useDispatchActions());
        await act(async () => { await result.current.handleStartPreparation('o1', 'u1'); });
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning');
    });
});
