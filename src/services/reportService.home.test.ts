import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
vi.mock('./authService', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock('../utils/logger', () => ({ Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { reportService } from './reportService';

const metrics = (total: number, count: number) => ({
    today: { orders_count: count, total_sales: total, pending_orders: 0 },
    comparison: { previous_sales: 0, sales_trend: 0, previous_orders: 0, orders_trend: 0 },
});

beforeEach(() => rpc.mockReset());

describe('reportService.getHomeSellers', () => {
    const range = { start: '2026-12-08T06:00:00.000Z', end: '2026-12-15T05:59:59.999Z' };
    it('llama get_home_sellers con tenant y la ventana', async () => {
        const rows = [{ seller_id: 's1', seller_name: 'Ana', orders_count: 3, total_sales: 60, avg_ticket: 20 }];
        rpc.mockResolvedValue({ data: rows, error: null });
        const r = await reportService.getHomeSellers('t1', range);
        expect(rpc).toHaveBeenCalledWith('get_home_sellers', { p_tenant_id: 't1', p_start_date: range.start, p_end_date: range.end });
        expect(r).toEqual(rows);
    });
    it('data null -> []', async () => {
        rpc.mockResolvedValue({ data: null, error: null });
        await expect(reportService.getHomeSellers('t1', range)).resolves.toEqual([]);
    });
    it('error -> rechaza', async () => {
        const err = new Error('x');
        rpc.mockResolvedValue({ data: null, error: err });
        await expect(reportService.getHomeSellers('t1', range)).rejects.toBe(err);
    });
});

describe('reportService.getTodaySales', () => {
    it('usa limites de dia SV (hoy y ayer) y no la zona del navegador', async () => {
        rpc.mockResolvedValue({ data: metrics(125, 4), error: null });
        const r = await reportService.getTodaySales('t1', 'u1', ['admin'], new Date('2026-12-14T15:00:00Z'));
        expect(rpc).toHaveBeenCalledWith('get_dashboard_metrics', {
            p_tenant_id: 't1', p_user_id: 'u1', p_roles: ['admin'],
            p_start_today: '2026-12-14T06:00:00.000Z', p_end_today: '2026-12-15T05:59:59.999Z',
            p_start_yesterday: '2026-12-13T06:00:00.000Z', p_end_yesterday: '2026-12-14T05:59:59.999Z',
        });
        expect(r).toEqual({ total: 125, orders: 4 });
    });
    it('a las 21:00 SV sigue siendo el dia SV en curso', async () => {
        rpc.mockResolvedValue({ data: metrics(0, 0), error: null });
        await reportService.getTodaySales('t', 'u', [], new Date('2026-12-14T03:00:00Z'));
        expect(rpc.mock.calls[0][1]).toMatchObject({ p_start_today: '2026-12-13T06:00:00.000Z', p_end_today: '2026-12-14T05:59:59.999Z' });
    });
    it('error -> rechaza', async () => {
        const err = new Error('x');
        rpc.mockResolvedValue({ data: null, error: err });
        await expect(reportService.getTodaySales('t', 'u', [], new Date())).rejects.toBe(err);
    });
});
