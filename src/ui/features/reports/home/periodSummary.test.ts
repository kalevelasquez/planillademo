import { describe, it, expect } from 'vitest';
import { periodSummary } from './periodSummary';

const pt = (current: number, previous: number) => ({ label: '', fullDate: '', current, previous });

describe('periodSummary', () => {
    it('suma y delta pct (+200%)', () => {
        expect(periodSummary([pt(10, 5), pt(20, 5)])).toEqual({ current: 30, previous: 10, delta: { kind: 'pct', value: 200 } });
    });
    it('decline: current 0 y previous 425.25 -> -100', () => {
        expect(periodSummary([pt(0, 425.25)]).delta).toEqual({ kind: 'pct', value: -100 });
    });
    it('crecimiento 150 vs 100 -> +50', () => {
        expect(periodSummary([pt(150, 100)]).delta).toEqual({ kind: 'pct', value: 50 });
    });
    it('un decimal: 125 vs 100 -> 25; 1 vs 8 -> -87.5', () => {
        expect(periodSummary([pt(125, 100)]).delta).toEqual({ kind: 'pct', value: 25 });
        expect(periodSummary([pt(1, 8)]).delta).toEqual({ kind: 'pct', value: -87.5 });
    });
    it('previous 0 y current > 0 -> no-previous (nunca +100%)', () => {
        expect(periodSummary([pt(50, 0)]).delta).toEqual({ kind: 'no-previous' });
    });
    it('ambos 0 -> no-sales', () => {
        expect(periodSummary([pt(0, 0), pt(0, 0)]).delta).toEqual({ kind: 'no-sales' });
    });
    it('serie vacia -> no-sales con totales 0', () => {
        expect(periodSummary([])).toEqual({ current: 0, previous: 0, delta: { kind: 'no-sales' } });
    });
    it('redondea sumas a centavos (evita ruido flotante)', () => {
        expect(periodSummary([pt(0.1, 0), pt(0.2, 0)]).current).toBe(0.3);
    });
});
