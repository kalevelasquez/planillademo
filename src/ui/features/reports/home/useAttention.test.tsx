import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

vi.mock('../../../../services/orderService', () => ({
    orderService: { getPendingSummary: vi.fn(), countByStatus: vi.fn() },
}));
vi.mock('../../../../services/productService', () => ({
    productService: { getLowStockSummary: vi.fn() },
}));

import { orderService } from '../../../../services/orderService';
import { productService } from '../../../../services/productService';
import { useAttention } from './useAttention';
import type { HomeAccess } from './useHomeAccess';

const pending = vi.mocked(orderService.getPendingSummary);
const byStatus = vi.mocked(orderService.countByStatus);
const lowStock = vi.mocked(productService.getLowStockSummary);

const ALL: HomeAccess = { approveOrders: true, dispatch: true, inventory: true, orders: true };
const NOW = new Date('2026-12-14T15:00:00Z'); // 14 dic 09:00 SV

const run = (access: HomeAccess, over: { now?: Date; tick?: number } = {}) =>
    renderHook(({ tick }) => useAttention({ tenantId: 't-1', access, now: over.now ?? NOW, tick }), { initialProps: { tick: over.tick ?? 0 } });

beforeEach(() => {
    vi.clearAllMocks();
    pending.mockResolvedValue({ count: 1, oldest: { id: 'o1', created_at: '2026-12-08T02:00:00Z', origin: 'web', channel: 'tienda' } });
    byStatus.mockResolvedValue(9);
    lowStock.mockResolvedValue({ count: 2, names: ['Aguacate', 'Mango'] });
});
afterEach(() => { vi.useRealTimers(); });

describe('useAttention', () => {
    it('con todos los permisos consulta las tres fuentes y arma los datos (edad en dias SV)', async () => {
        const { result } = run(ALL);
        expect(result.current.isLoading).toBe(true);
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        expect(pending).toHaveBeenCalledWith('t-1');
        expect(byStatus).toHaveBeenCalledWith('t-1', 'Approved');
        expect(lowStock).toHaveBeenCalledWith(2);
        expect(result.current.data).toEqual({
            pending: { count: 1, ageDays: 7, source: 'store' },
            approved: 9,
            lowStock: { count: 2, names: ['Aguacate', 'Mango'] },
        });
        expect(result.current.error).toBeNull();
    });

    it('sin permiso: no consulta y deja esa tarjeta en null', async () => {
        const { result } = run({ approveOrders: false, dispatch: true, inventory: false, orders: false });
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(pending).not.toHaveBeenCalled();
        expect(lowStock).not.toHaveBeenCalled();
        expect(byStatus).toHaveBeenCalledTimes(1);
        expect(result.current.data).toEqual({ pending: null, approved: 9, lowStock: null });
    });

    it('sin ningun permiso: no consulta nada y no queda cargando', () => {
        const { result } = run({ approveOrders: false, dispatch: false, inventory: false, orders: true });
        expect(pending).not.toHaveBeenCalled();
        expect(byStatus).not.toHaveBeenCalled();
        expect(lowStock).not.toHaveBeenCalled();
        expect(result.current.isLoading).toBe(false);
    });

    it('pedido de hoy -> ageDays 0; pedido interno -> source internal; sin pendientes -> ageDays null', async () => {
        pending.mockResolvedValue({ count: 2, oldest: { id: 'o1', created_at: '2026-12-14T07:00:00Z', origin: 'interno', channel: null } });
        const { result } = run(ALL);
        await waitFor(() => expect(result.current.data).not.toBeNull());
        expect(result.current.data?.pending).toEqual({ count: 2, ageDays: 0, source: 'internal' });

        pending.mockResolvedValue({ count: 0, oldest: null });
        const second = run(ALL);
        await waitFor(() => expect(second.result.current.data).not.toBeNull());
        expect(second.result.current.data?.pending).toEqual({ count: 0, ageDays: null, source: 'internal' });
    });

    it.each([
        ['web', 'tienda', 'store'],
        ['web', 'whatsapp', 'whatsapp'],
        ['interno', null, 'internal'],
        ['interno', 'whatsapp', 'whatsapp'],
        ['web', null, 'store'],
    ] as const)('W3: origin %s + channel %s -> source %s (valores reales del esquema)', async (origin, channel, source) => {
        pending.mockResolvedValue({ count: 1, oldest: { id: 'o1', created_at: '2026-12-14T07:00:00Z', origin, channel } });
        const { result } = run(ALL);
        await waitFor(() => expect(result.current.data).not.toBeNull());
        expect(result.current.data?.pending?.source).toBe(source);
    });

    it('W1: si UNA fuente falla las otras siguen (datos de las que cargaron, failed lista la que fallo, error null)', async () => {
        pending.mockRejectedValueOnce(new Error('boom'));
        const { result } = run(ALL);
        await waitFor(() => expect(result.current.failed).toEqual(['pending']));
        expect(result.current.isLoading).toBe(false);
        expect(result.current.error).toBeNull();
        expect(result.current.data).toEqual({ pending: null, approved: 9, lowStock: { count: 2, names: ['Aguacate', 'Mango'] } });

        await act(async () => { result.current.retry('pending'); });
        await waitFor(() => expect(result.current.failed).toEqual([]));
        expect(result.current.data?.pending).toEqual({ count: 1, ageDays: 7, source: 'store' });
        expect(pending).toHaveBeenCalledTimes(2);
        expect(byStatus).toHaveBeenCalledTimes(1);
        expect(lowStock).toHaveBeenCalledTimes(1);
    });

    it('W1: si TODAS las fuentes habilitadas fallan sin datos -> data null + error; retry() reintenta las que fallaron', async () => {
        pending.mockRejectedValueOnce(new Error('a'));
        byStatus.mockRejectedValueOnce(new Error('b'));
        lowStock.mockRejectedValueOnce(new Error('c'));
        const { result } = run(ALL);
        await waitFor(() => expect(result.current.error).not.toBeNull());
        expect(result.current.data).toBeNull();
        expect(result.current.failed).toEqual(['pending', 'approved', 'lowStock']);

        await act(async () => { result.current.retry(); });
        await waitFor(() => expect(result.current.data).not.toBeNull());
        expect(result.current.error).toBeNull();
        expect(result.current.failed).toEqual([]);
        expect(pending).toHaveBeenCalledTimes(2);
        expect(byStatus).toHaveBeenCalledTimes(2);
        expect(lowStock).toHaveBeenCalledTimes(2);
    });

    it('W1: con una sola fuente habilitada que falla es "todas fallaron" (data null + error)', async () => {
        byStatus.mockRejectedValueOnce(new Error('b'));
        const { result } = run({ approveOrders: false, dispatch: true, inventory: false, orders: false });
        await waitFor(() => expect(result.current.error).not.toBeNull());
        expect(result.current.data).toBeNull();
        expect(result.current.failed).toEqual(['approved']);
    });

    it('un cambio de tick refetchea las tres fuentes y conserva datos mientras tanto', async () => {
        const { result, rerender } = run(ALL);
        await waitFor(() => expect(result.current.data).not.toBeNull());
        const before = result.current.data;
        rerender({ tick: 1 });
        expect(result.current.data).toEqual(before);
        expect(result.current.isLoading).toBe(false);
        await waitFor(() => expect(pending).toHaveBeenCalledTimes(2));
        expect(byStatus).toHaveBeenCalledTimes(2);
        expect(lowStock).toHaveBeenCalledTimes(2);
    });

    it('updatedAt = el ultimo exito mas reciente entre las fuentes (null antes del primero)', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-14T15:00:00Z'));
        const { result, rerender } = run(ALL);
        expect(result.current.updatedAt).toBeNull();
        await waitFor(() => expect(result.current.data).not.toBeNull());
        expect(result.current.updatedAt?.toISOString()).toBe('2026-12-14T15:00:00.000Z');

        vi.setSystemTime(new Date('2026-12-14T15:01:00Z'));
        rerender({ tick: 1 });
        await waitFor(() => expect(result.current.updatedAt?.toISOString()).toBe('2026-12-14T15:01:00.000Z'));
    });
});
