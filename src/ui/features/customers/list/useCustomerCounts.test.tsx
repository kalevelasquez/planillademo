import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const getCustomerCounts = vi.fn();
vi.mock('../../../../services/customerService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/customerService')>()),
    customerService: { getCustomerCounts: (...a: unknown[]) => getCustomerCounts(...a) },
}));

import { useCustomerCounts } from './useCustomerCounts';

const COUNTS = (all: number) => ({ all, mayoreo: 1, cliente: 2, empleado: 3, inactive: 4, unassigned: 5, eligible: 6 });

beforeEach(() => {
    vi.clearAllMocks();
    getCustomerCounts.mockResolvedValue(COUNTS(11));
});

describe('useCustomerCounts (ACL-02)', () => {
    it('mientras carga: counts null (la UI muestra "—")', async () => {
        const { result } = renderHook(() => useCustomerCounts(true, 0));
        expect(result.current.counts).toBeNull();
        expect(result.current.isLoading).toBe(true);
        await waitFor(() => expect(result.current.counts).not.toBeNull());
    });

    it('al resolver: expone los conteos y pide con hideGuests', async () => {
        const { result } = renderHook(() => useCustomerCounts(true, 0));
        await waitFor(() => expect(result.current.counts).toEqual(COUNTS(11)));
        expect(getCustomerCounts).toHaveBeenCalledWith({ hideGuests: true });
        expect(result.current.isLoading).toBe(false);
        expect(result.current.error).toBe(false);
    });

    it('error: counts null y error true', async () => {
        getCustomerCounts.mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useCustomerCounts(true, 0));
        await waitFor(() => expect(result.current.error).toBe(true));
        expect(result.current.counts).toBeNull();
        expect(result.current.isLoading).toBe(false);
    });

    it('cambiar refreshKey vuelve a consultar y conserva el valor previo mientras tanto', async () => {
        const { result, rerender } = renderHook(({ k }) => useCustomerCounts(true, k), { initialProps: { k: 0 } });
        await waitFor(() => expect(result.current.counts?.all).toBe(11));
        let resolve!: (v: unknown) => void;
        getCustomerCounts.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
        rerender({ k: 1 });
        expect(getCustomerCounts).toHaveBeenCalledTimes(2);
        expect(result.current.counts?.all).toBe(11); // sin parpadeo a "—"
        await act(async () => { resolve(COUNTS(12)); });
        await waitFor(() => expect(result.current.counts?.all).toBe(12));
    });

    it('cambiar hideGuests invalida los conteos viejos ("—") y re-consulta', async () => {
        const { result, rerender } = renderHook(({ h }) => useCustomerCounts(h, 0), { initialProps: { h: true } });
        await waitFor(() => expect(result.current.counts?.all).toBe(11));
        getCustomerCounts.mockResolvedValueOnce(COUNTS(13));
        rerender({ h: false });
        expect(result.current.counts).toBeNull();
        await waitFor(() => expect(result.current.counts?.all).toBe(13));
        expect(getCustomerCounts).toHaveBeenLastCalledWith({ hideGuests: false });
    });

    it('una respuesta vieja que llega tarde se ignora', async () => {
        let resolveOld!: (v: unknown) => void;
        getCustomerCounts.mockReturnValueOnce(new Promise((r) => { resolveOld = r; }));
        const { result, rerender } = renderHook(({ h }) => useCustomerCounts(h, 0), { initialProps: { h: true } });
        getCustomerCounts.mockResolvedValueOnce(COUNTS(20));
        rerender({ h: false });
        await waitFor(() => expect(result.current.counts?.all).toBe(20));
        await act(async () => { resolveOld(COUNTS(99)); });
        expect(result.current.counts?.all).toBe(20);
    });
});
