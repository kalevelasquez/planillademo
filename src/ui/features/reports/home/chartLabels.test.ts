import { describe, it, expect } from 'vitest';
import { chartDayLabel, chartTicks } from './chartLabels';

describe('chartDayLabel (Intl, no el to_char del RPC)', () => {
    it('es: "14 dic"', () => {
        expect(chartDayLabel('2026-12-14', 'es')).toMatch(/^14 dic\.?$/);
    });
    it('en: "Dec 14"', () => {
        expect(chartDayLabel('2026-12-14', 'en')).toBe('Dec 14');
    });
    it('no depende de la zona del navegador (fecha de calendario pura)', () => {
        expect(chartDayLabel('2026-01-01', 'en')).toBe('Jan 1');
        expect(chartDayLabel('2026-03-31', 'en')).toBe('Mar 31');
    });
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** `n` fechas consecutivas ('YYYY-MM-DD') que terminan el 2026-12-14. */
const dates = (n: number): string[] =>
    Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 11, 14) - (n - 1 - i) * DAY_MS).toISOString().slice(0, 10));
const indicesOf = (all: string[], ticks: string[]): number[] => ticks.map(t => all.indexOf(t));

describe('chartTicks (S1: primer y ultimo tick siempre incluidos, repartidos parejo)', () => {
    it('7 dias -> los 7 (un tick por dia)', () => {
        const all = dates(7);
        expect(chartTicks(all, 7)).toEqual(all);
    });

    it('30 dias -> cada ~5, con el primero (0) y el ultimo (29)', () => {
        const all = dates(30);
        expect(indicesOf(all, chartTicks(all, 30))).toEqual([0, 5, 10, 15, 19, 24, 29]);
    });

    it('90 dias -> cada ~15, con el primero (0) y el ultimo (89)', () => {
        const all = dates(90);
        expect(indicesOf(all, chartTicks(all, 90))).toEqual([0, 15, 30, 45, 59, 74, 89]);
    });

    it('el ultimo punto esta SIEMPRE, sin duplicados y en orden, aunque la serie no mida exactamente el periodo', () => {
        for (const [n, days] of [[29, 30], [31, 30], [88, 90], [6, 7], [10, 7]] as const) {
            const all = dates(n);
            const idx = indicesOf(all, chartTicks(all, days));
            expect(idx[0]).toBe(0);
            expect(idx[idx.length - 1]).toBe(n - 1);
            expect(idx).toEqual([...new Set(idx)].sort((a, b) => a - b));
        }
    });

    it('serie de 1 punto -> ese punto; de 2 -> ambos; vacia -> []', () => {
        expect(chartTicks(dates(1), 30)).toEqual(dates(1));
        expect(chartTicks(dates(2), 90)).toEqual(dates(2));
        expect(chartTicks([], 7)).toEqual([]);
    });
});
