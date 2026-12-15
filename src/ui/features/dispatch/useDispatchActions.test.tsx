import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { i18nMock } from './dispatchTestUtils';

const mocks = vi.hoisted(() => ({
    toast: vi.fn(),
    start: vi.fn(),
    complete: vi.fn(),
    cancel: vi.fn(),
    assign: vi.fn(),
}));

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../utils/logger', () => ({ Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../../../services/orderService', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: { startPreparation: mocks.start, completeDelivery: mocks.complete, cancelDispatchOrder: mocks.cancel, assignDispatcher: mocks.assign },
}));

import { DispatchError, DispatchStaleError } from '../../../services/orderService';
import { useDispatchActions } from './useDispatchActions';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.start.mockResolvedValue(undefined);
    mocks.complete.mockResolvedValue(undefined);
    mocks.cancel.mockResolvedValue(undefined);
    mocks.assign.mockResolvedValue([{ id: 'o1', ok: true, code: null, orderNumber: 'PED-1' }]);
});

describe('useDispatchActions (slim)', () => {
    it('exposes the four handlers + isProcessingId (no list state)', () => {
        const { result } = renderHook(() => useDispatchActions());
        expect(Object.keys(result.current).sort()).toEqual([
            'handleAssignDispatcher', 'handleCancelOrder', 'handleCompleteDelivery', 'handleStartPreparation', 'isProcessingId',
        ]);
        expect(result.current.isProcessingId).toBeNull();
    });

    it('start: calls the service with the order id only (server stamps the actor), resolves true and toasts success', async () => {
        const { result } = renderHook(() => useDispatchActions());
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleStartPreparation('o1'); });
        expect(ok).toBe(true);
        expect(mocks.start).toHaveBeenCalledWith('o1');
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
        act(() => { pending = result.current.handleStartPreparation('o1'); });
        await waitFor(() => expect(result.current.isProcessingId).toBe('o1'));
        await act(async () => { release(); await pending; });
        expect(result.current.isProcessingId).toBeNull();
    });

    it('stale write: resolves false, warns "changed state" and notifies onStale (to refetch)', async () => {
        mocks.start.mockRejectedValue(new DispatchStaleError());
        const onStale = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleStartPreparation('o1'); });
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
        await act(async () => { await result.current.handleStartPreparation('o1'); });
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning');
    });

    it('onStale is AWAITED: toast -> await onStale -> action resolves (isProcessingId cleared after)', async () => {
        mocks.start.mockRejectedValue(new DispatchStaleError());
        const order: string[] = [];
        mocks.toast.mockImplementation((msg: string) => { order.push(`toast:${msg}`); });
        let releaseStale: () => void = () => {};
        const onStale = vi.fn(() => new Promise<void>(resolve => { releaseStale = () => { order.push('stale-done'); resolve(); }; }));
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        let settled = false;
        let pending: Promise<boolean> | undefined;
        act(() => { pending = result.current.handleStartPreparation('o1').then(v => { settled = true; order.push('resolved'); return v; }); });
        await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
        expect(settled).toBe(false);
        expect(result.current.isProcessingId).toBe('o1');
        await act(async () => { releaseStale(); await pending; });
        expect(order).toEqual(['toast:dispatch.errors.stale', 'stale-done', 'resolved']);
        expect(result.current.isProcessingId).toBeNull();
    });

    it.each([
        ['forbidden', 'dispatch.errors.forbidden'],
        ['notFound', 'dispatch.errors.notFound'],
        ['invalidDispatcher', 'dispatch.errors.invalidDispatcher'],
    ] as const)('non-stale DispatchError (%s) toasts t(err.i18nKey) and does NOT call onStale', async (kind, key) => {
        mocks.complete.mockRejectedValue(new DispatchError(kind, key));
        const onStale = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleCompleteDelivery('o2'); });
        expect(ok).toBe(false);
        expect(mocks.toast).toHaveBeenCalledWith(key, 'error');
        expect(mocks.toast).not.toHaveBeenCalledWith('dispatch.errors.deliver', 'error');
        expect(onStale).not.toHaveBeenCalled();
    });

    it('a generic DispatchError falls back to the action-specific message', async () => {
        mocks.cancel.mockRejectedValue(new DispatchError('generic', 'dispatch.errors.generic'));
        const { result } = renderHook(() => useDispatchActions());
        await act(async () => { await result.current.handleCancelOrder('o3'); });
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.cancel', 'error');
    });
});

describe('useDispatchActions.handleAssignDispatcher', () => {
    it('ok: calls assignDispatcher([id], dispatcher), toasts success, awaits onAssigned (refetch), resolves true', async () => {
        const onAssigned = vi.fn().mockResolvedValue(undefined);
        const { result } = renderHook(() => useDispatchActions({ onAssigned }));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleAssignDispatcher('o1', 'd1'); });
        expect(ok).toBe(true);
        expect(mocks.assign).toHaveBeenCalledWith(['o1'], 'd1');
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.success_assigned', 'success');
        expect(onAssigned).toHaveBeenCalledTimes(1);
        expect(result.current.isProcessingId).toBeNull();
    });

    it('unassign (null): uses the unassigned success message', async () => {
        const { result } = renderHook(() => useDispatchActions());
        await act(async () => { await result.current.handleAssignDispatcher('o1', null); });
        expect(mocks.assign).toHaveBeenCalledWith(['o1'], null);
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.success_unassigned', 'success');
    });

    it('item WA001: stale warning + awaited onStale, resolves false, no success toast', async () => {
        mocks.assign.mockResolvedValue([{ id: 'o1', ok: false, code: 'WA001', orderNumber: 'PED-1' }]);
        const onStale = vi.fn().mockResolvedValue(undefined);
        const onAssigned = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale, onAssigned }));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleAssignDispatcher('o1', 'd1'); });
        expect(ok).toBe(false);
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning');
        expect(onStale).toHaveBeenCalledTimes(1);
        expect(onAssigned).not.toHaveBeenCalled();
        expect(mocks.toast).not.toHaveBeenCalledWith('dispatch.success_assigned', 'success');
    });

    it('item WA004 -> notFound toast; other item code -> assign toast; neither calls onStale', async () => {
        const onStale = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        mocks.assign.mockResolvedValue([{ id: 'o1', ok: false, code: 'WA004', orderNumber: null }]);
        await act(async () => { await result.current.handleAssignDispatcher('o1', 'd1'); });
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.notFound', 'error');
        mocks.assign.mockResolvedValue([{ id: 'o1', ok: false, code: 'XX000', orderNumber: null }]);
        await act(async () => { await result.current.handleAssignDispatcher('o1', 'd1'); });
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.assign', 'error');
        expect(onStale).not.toHaveBeenCalled();
    });

    it('RPC-level DispatchError: forbidden -> its i18nKey; stale -> stale flow', async () => {
        const onStale = vi.fn();
        const { result } = renderHook(() => useDispatchActions({ onStale }));
        mocks.assign.mockRejectedValue(new DispatchError('forbidden', 'dispatch.errors.forbidden'));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleAssignDispatcher('o1', 'd1'); });
        expect(ok).toBe(false);
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.forbidden', 'error');
        mocks.assign.mockRejectedValue(new DispatchStaleError());
        await act(async () => { await result.current.handleAssignDispatcher('o1', 'd1'); });
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning');
        expect(onStale).toHaveBeenCalledTimes(1);
    });

    it('unexpected (non-Dispatch) error -> assign toast, resolves false', async () => {
        mocks.assign.mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useDispatchActions());
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.handleAssignDispatcher('o1', 'd1'); });
        expect(ok).toBe(false);
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.assign', 'error');
    });
});
