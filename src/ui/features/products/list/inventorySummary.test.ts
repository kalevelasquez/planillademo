import { describe, it, expect, afterEach, vi } from 'vitest';
import { computeInventorySummary, stockBarRatio, daysInStorage, type SummaryRow } from './inventorySummary';

// "Hoy" = 2026-06-30 (local). entry D-24 = 2026-06-06, D-23 = 2026-06-07.
const TODAY = new Date(2026, 5, 30, 15, 30);

const row = (over: Partial<SummaryRow> = {}): SummaryRow => ({
    id: 'r', status: 'active', available_quantity: 10, price: 5, entry_date: '2026-06-29', category_id: 'c1', ...over,
});

describe('computeInventorySummary', () => {
    it('totals and value', () => {
        const { kpis } = computeInventorySummary([
            row({ id: 'a', available_quantity: 10, price: 5 }),
            row({ id: 'b', available_quantity: 20, price: 2 }),
        ], TODAY);
        expect(kpis.stockTotal).toBe(30);
        expect(kpis.value).toBe(90);
        expect(kpis.lotCount).toBe(2);
    });

    it('excludes unavailable lots from every KPI, count and max', () => {
        const s = computeInventorySummary([row({ status: 'unavailable', available_quantity: 100, entry_date: '2026-01-01' })], TODAY);
        expect(s.kpis).toEqual({ stockTotal: 0, lotCount: 0, value: 0, lowStock: 0, aged: 0 });
        expect(s.countsByCategory).toEqual({});
        expect(s.maxStock).toBe(0);
    });

    it('includes incomplete lots (stock total and low stock)', () => {
        const { kpis } = computeInventorySummary([row({ status: 'incomplete', available_quantity: 8 })], TODAY);
        expect(kpis.stockTotal).toBe(8);
        expect(kpis.lowStock).toBe(1);
    });

    it('clamps negative stock to 0 and still counts it as low stock', () => {
        const s = computeInventorySummary([row({ available_quantity: -5, price: 10 })], TODAY);
        expect(s.kpis.stockTotal).toBe(0);
        expect(s.kpis.value).toBe(0);
        expect(s.kpis.lowStock).toBe(1);
        expect(s.maxStock).toBe(0);
    });

    it('low stock boundary: 39 counts, 40 does not', () => {
        const { kpis } = computeInventorySummary([
            row({ id: 'a', available_quantity: 39 }), row({ id: 'b', available_quantity: 40 }),
        ], TODAY);
        expect(kpis.lowStock).toBe(1);
    });

    it('24-day boundary: D-24 counts, D-23 does not', () => {
        const { kpis } = computeInventorySummary([
            row({ id: 'a', available_quantity: 5, entry_date: '2026-06-06' }),
            row({ id: 'b', available_quantity: 5, entry_date: '2026-06-07' }),
        ], TODAY);
        expect(kpis.aged).toBe(1);
    });

    it('aged requires stock > 0', () => {
        const { kpis } = computeInventorySummary([row({ available_quantity: 0, entry_date: '2026-05-31' })], TODAY);
        expect(kpis.aged).toBe(0);
    });

    it('NULL entry date is excluded from aged but counted elsewhere', () => {
        const { kpis } = computeInventorySummary([row({ entry_date: null, available_quantity: 10, price: 3 })], TODAY);
        expect(kpis.aged).toBe(0);
        expect(kpis.stockTotal).toBe(10);
        expect(kpis.value).toBe(30);
        expect(kpis.lotCount).toBe(1);
    });

    it('counts per category; null category only counts in lotCount (Todos)', () => {
        const s = computeInventorySummary([
            row({ id: 'a', category_id: 'c1' }), row({ id: 'b', category_id: 'c1' }),
            row({ id: 'c', category_id: 'c2' }), row({ id: 'd', category_id: null }),
        ], TODAY);
        expect(s.countsByCategory).toEqual({ c1: 2, c2: 1 });
        expect(s.kpis.lotCount).toBe(4);
    });

    it('maxStock is the highest clamped stock among included lots', () => {
        const s = computeInventorySummary([
            row({ id: 'a', available_quantity: 50 }), row({ id: 'b', available_quantity: 200 }),
            row({ id: 'c', status: 'unavailable', available_quantity: 900 }), row({ id: 'd', available_quantity: -9 }),
        ], TODAY);
        expect(s.maxStock).toBe(200);
    });

    it('empty input', () => {
        expect(computeInventorySummary([], TODAY)).toEqual({
            kpis: { stockTotal: 0, lotCount: 0, value: 0, lowStock: 0, aged: 0 }, countsByCategory: {}, maxStock: 0,
        });
    });
});

describe('stockBarRatio', () => {
    it.each([
        [50, 200, 0.25],
        [200, 200, 1],
        [300, 200, 1],
        [-5, 200, 0],
        [0, 200, 0],
        [10, 0, 0],
        [10, -3, 0],
    ])('qty %d max %d -> %d', (qty, max, expected) => {
        expect(stockBarRatio(qty, max)).toBe(expected);
    });
});

describe('daysInStorage', () => {
    const originalTZ = process.env.TZ;
    afterEach(() => { process.env.TZ = originalTZ; vi.useRealTimers(); });

    it('null / empty / malformed -> null', () => {
        expect(daysInStorage(null, TODAY)).toBeNull();
        expect(daysInStorage('', TODAY)).toBeNull();
        expect(daysInStorage('not-a-date', TODAY)).toBeNull();
    });

    it('counts calendar days between local dates', () => {
        expect(daysInStorage('2026-06-30', TODAY)).toBe(0);
        expect(daysInStorage('2026-06-29', TODAY)).toBe(1);
        expect(daysInStorage('2026-06-06', TODAY)).toBe(24);
        expect(daysInStorage('2026-06-07', TODAY)).toBe(23);
    });

    it('does not depend on the time of day of "today"', () => {
        expect(daysInStorage('2026-06-29', new Date(2026, 5, 30, 0, 0, 1))).toBe(1);
        expect(daysInStorage('2026-06-29', new Date(2026, 5, 30, 23, 59, 59))).toBe(1);
    });

    it('is not off by one in a UTC-6 timezone (DATE parsed as local, not UTC midnight)', () => {
        process.env.TZ = 'America/El_Salvador';
        const lateEvening = new Date(2026, 5, 30, 20, 0); // 20:00 local = 02:00Z del dia siguiente
        expect(daysInStorage('2026-06-29', lateEvening)).toBe(1);
        expect(daysInStorage('2026-06-30', lateEvening)).toBe(0);
    });

    it('is stable across a DST change', () => {
        process.env.TZ = 'America/New_York';
        expect(daysInStorage('2026-03-01', new Date(2026, 2, 20, 12))).toBe(19);
    });

    it('clamps future dates to 0', () => {
        expect(daysInStorage('2026-07-10', TODAY)).toBe(0);
    });
});
