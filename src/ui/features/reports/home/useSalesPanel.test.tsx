import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

vi.mock('../../../../services/reportService', () => ({
    reportService: { getSalesTrend: vi.fn(), getTodaySales: vi.fn(), getHomeSellers: vi.fn() },
}));
vi.mock('../../../../services/orderService', () => ({
    orderService: { countSalesOrders: vi.fn() },
}));

import { reportService } from '../../../../services/reportService';
import { orderService } from '../../../../services/orderService';
import { useSalesPanel, type SalesPeriod } from './useSalesPanel';

const trend = vi.mocked(reportService.getSalesTrend);
const today = vi.mocked(reportService.getTodaySales);
const count = vi.mocked(orderService.countSalesOrders);

const NOW = new Date('2026-12-14T15:00:00Z');
const POINTS = [
    { label: 'a', fullDate: '2026-12-13', current: 100, previous: 50 },
    { label: 'b', fullDate: '2026-12-14', current: 50, previous: 50 },
];

const run = (over: { days?: SalesPeriod; enabled?: boolean; tick?: number } = {}) =>
    renderHook(
        ({ days, tick }) => useSalesPanel({ tenantId: 't-1', userId: 'u-1', roles: ['admin'], days, now: NOW, enabled: over.enabled ?? true, tick }),
        { initialProps: { days: (over.days ?? 7) as SalesPeriod, tick: over.tick ?? 0 } },
    );

beforeEach(() => {
    vi.clearAllMocks();
    trend.mockResolvedValue(POINTS);
    today.mockResolvedValue({ total: 100, orders: 2 });
    count.mockResolvedValueOnce(5).mockResolvedValueOnce(4);
});

describe('useSalesPanel', () => {
    it('consulta serie, hoy y conteos con ventanas SV (actual y anterior) para N = 7', async () => {
        const { result } = run();
        await waitFor(() => expect(result.current.data).not.toBeNull());

        expect(trend).toHaveBeenCalledWith('t-1', 'u-1', ['admin'], 7);
        expect(today).toHaveBeenCalledWith('t-1', 'u-1', ['admin'], NOW);
        expect(count).toHaveBeenCalledWith('t-1', '2026-12-08T06:00:00.000Z', '2026-12-15T05:59:59.999Z');
        expect(count).toHaveBeenCalledWith('t-1', '2026-12-01T06:00:00.000Z', '2026-12-08T05:59:59.999Z');
    });

    it('arma los datos: totales de la serie, delta, hoy y pedidos de ambos periodos, con el periodo cargado', async () => {
        const { result } = run();
        await waitFor(() => expect(result.current.data).not.toBeNull());
        expect(result.current.data).toEqual({
            days: 7,
            points: POINTS,
            summary: { current: 150, previous: 100, delta: { kind: 'pct', value: 50 } },
            today: { total: 100, orders: 2 },
            currentOrders: 5,
            previousOrders: 4,
        });
    });

    it('cambiar a 30 refetchea con N = 30 y ventanas de 30 dias; los datos nuevos traen days = 30', async () => {
        count.mockResolvedValue(1);
        const { result, rerender } = run();
        await waitFor(() => expect(result.current.data?.days).toBe(7));

        rerender({ days: 30, tick: 0 });
        await waitFor(() => expect(result.current.data?.days).toBe(30));
        expect(trend).toHaveBeenLastCalledWith('t-1', 'u-1', ['admin'], 30);
        expect(count).toHaveBeenCalledWith('t-1', '2026-11-15T06:00:00.000Z', '2026-12-15T05:59:59.999Z');
    });

    it('mientras llega el periodo nuevo, los datos viejos conservan SU days (el panel puede detectar el desfase)', async () => {
        let release!: (v: typeof POINTS) => void;
        const { result, rerender } = run();
        await waitFor(() => expect(result.current.data?.days).toBe(7));

        trend.mockReturnValueOnce(new Promise(res => { release = res; }));
        count.mockResolvedValue(1);
        rerender({ days: 90, tick: 0 });
        expect(result.current.data?.days).toBe(7);
        release(POINTS);
        await waitFor(() => expect(result.current.data?.days).toBe(90));
    });

    it('enabled=false no consulta nada', () => {
        const { result } = run({ enabled: false });
        expect(trend).not.toHaveBeenCalled();
        expect(today).not.toHaveBeenCalled();
        expect(count).not.toHaveBeenCalled();
        expect(result.current.isLoading).toBe(false);
    });

    it('si un servicio falla, expone el error sin datos', async () => {
        trend.mockRejectedValue(new Error('boom'));
        const { result } = run();
        await waitFor(() => expect(result.current.error).not.toBeNull());
        expect(result.current.data).toBeNull();
    });

    describe('W5: un fetch por (days, tick), aunque now y tick lleguen por separado', () => {
        const NOW2 = new Date('2026-12-14T15:01:00Z');
        const runWithNow = () =>
            renderHook(
                ({ days, tick, now }) => useSalesPanel({ tenantId: 't-1', userId: 'u-1', roles: ['admin'], days, now, enabled: true, tick }),
                { initialProps: { days: 7 as SalesPeriod, tick: 0, now: NOW } },
            );

        it('un cambio de `now` SIN cambio de tick no refetchea', async () => {
            count.mockResolvedValue(1);
            const { result, rerender } = runWithNow();
            await waitFor(() => expect(result.current.data).not.toBeNull());
            rerender({ days: 7, tick: 0, now: NOW2 });
            await act(async () => { await Promise.resolve(); });
            expect(trend).toHaveBeenCalledTimes(1);
            expect(today).toHaveBeenCalledTimes(1);
            expect(count).toHaveBeenCalledTimes(2);
        });

        it('now primero y tick despues: exactamente 1 fetch por tick, con el `now` vigente al llamar', async () => {
            count.mockResolvedValue(1);
            const { result, rerender } = runWithNow();
            await waitFor(() => expect(result.current.data).not.toBeNull());
            rerender({ days: 7, tick: 0, now: NOW2 });
            rerender({ days: 7, tick: 1, now: NOW2 });
            await waitFor(() => expect(trend).toHaveBeenCalledTimes(2));
            expect(today).toHaveBeenCalledTimes(2);
            expect(today).toHaveBeenLastCalledWith('t-1', 'u-1', ['admin'], NOW2);
            expect(count).toHaveBeenCalledTimes(4);
        });

        it('cambiar de periodo: exactamente 1 fetch por cambio (4 llamadas), no por cada `now`', async () => {
            count.mockResolvedValue(1);
            const { result, rerender } = runWithNow();
            await waitFor(() => expect(result.current.data?.days).toBe(7));
            rerender({ days: 30, tick: 0, now: NOW2 });
            await waitFor(() => expect(result.current.data?.days).toBe(30));
            expect(trend).toHaveBeenCalledTimes(2);
            expect(today).toHaveBeenCalledTimes(2);
            expect(count).toHaveBeenCalledTimes(4);
        });
    });

    it('un tick refetchea todo (4 llamadas mas)', async () => {
        count.mockResolvedValue(1);
        const { result, rerender } = run();
        await waitFor(() => expect(result.current.data).not.toBeNull());
        rerender({ days: 7, tick: 1 });
        await waitFor(() => expect(trend).toHaveBeenCalledTimes(2));
        expect(today).toHaveBeenCalledTimes(2);
        expect(count).toHaveBeenCalledTimes(4);
    });
});
