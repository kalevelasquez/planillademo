import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../../../../services/reportService', () => ({
    reportService: { getHomeSellers: vi.fn() },
}));

import { reportService } from '../../../../services/reportService';
import { useHomeSellers } from './useHomeSellers';
import type { SalesPeriod } from './useSalesPanel';

const sellers = vi.mocked(reportService.getHomeSellers);
const NOW = new Date('2026-12-14T15:00:00Z');
const ROWS = [{ seller_id: 's1', seller_name: 'Ana', orders_count: 3, total_sales: 60, avg_ticket: 20 }];

const run = (over: { days?: SalesPeriod; enabled?: boolean; tick?: number } = {}) =>
    renderHook(
        ({ days, tick }) => useHomeSellers({ tenantId: 't-1', days, now: NOW, enabled: over.enabled ?? true, tick }),
        { initialProps: { days: (over.days ?? 7) as SalesPeriod, tick: over.tick ?? 0 } },
    );

beforeEach(() => {
    vi.clearAllMocks();
    sellers.mockResolvedValue(ROWS);
});

describe('useHomeSellers', () => {
    it('consulta con la ventana actual de periodWindow y etiqueta los datos con days', async () => {
        const { result } = run();
        await waitFor(() => expect(result.current.data).not.toBeNull());
        expect(sellers).toHaveBeenCalledWith('t-1', { start: '2026-12-08T06:00:00.000Z', end: '2026-12-15T05:59:59.999Z' });
        expect(result.current.data).toEqual({ days: 7, rows: ROWS });
    });

    it('cambiar de periodo refetchea con la ventana de 30 dias', async () => {
        const { result, rerender } = run();
        await waitFor(() => expect(result.current.data?.days).toBe(7));
        rerender({ days: 30, tick: 0 });
        await waitFor(() => expect(result.current.data?.days).toBe(30));
        expect(sellers).toHaveBeenLastCalledWith('t-1', { start: '2026-11-15T06:00:00.000Z', end: '2026-12-15T05:59:59.999Z' });
    });

    it('enabled=false no consulta', () => {
        const { result } = run({ enabled: false });
        expect(sellers).not.toHaveBeenCalled();
        expect(result.current.isLoading).toBe(false);
    });

    it('un tick refetchea', async () => {
        const { result, rerender } = run();
        await waitFor(() => expect(result.current.data).not.toBeNull());
        rerender({ days: 7, tick: 1 });
        await waitFor(() => expect(sellers).toHaveBeenCalledTimes(2));
    });

    it('si el servicio falla, expone el error sin datos', async () => {
        sellers.mockRejectedValue(new Error('boom'));
        const { result } = run();
        await waitFor(() => expect(result.current.error).not.toBeNull());
        expect(result.current.data).toBeNull();
    });
});
