import { describe, it, expect } from 'vitest';
import { svParts, svDayBounds, svMonthBounds } from './svTime';

const utc = (s: string) => new Date(s);

describe('svParts (SV = UTC-6 fijo)', () => {
    it('15:00 UTC es 09:00 SV del mismo dia', () => {
        expect(svParts(utc('2026-12-14T15:00:00Z'))).toMatchObject({ year: 2026, month: 12, day: 14, hour: 9, minute: 0 });
    });
    it('02:00 UTC es 20:00 SV del dia anterior (independiente de la zona del navegador)', () => {
        expect(svParts(utc('2026-12-15T02:00:00Z'))).toMatchObject({ month: 12, day: 14, hour: 20 });
    });
    it('bordes: 06:00 UTC = 00:00 SV; 05:59:59 UTC = 23:59 SV del dia previo', () => {
        expect(svParts(utc('2026-12-14T06:00:00Z'))).toMatchObject({ day: 14, hour: 0, minute: 0 });
        expect(svParts(utc('2026-12-14T05:59:59Z'))).toMatchObject({ day: 13, hour: 23, minute: 59 });
    });
    it('cruza fin de anio', () => {
        expect(svParts(utc('2027-01-01T03:00:00Z'))).toMatchObject({ year: 2026, month: 12, day: 31, hour: 21 });
    });
});

describe('svDayBounds', () => {
    it('21:00 SV del 13 dic: dia 13 = 06:00Z .. 05:59:59.999Z del 14 (fin inclusivo = siguiente medianoche - 1 ms)', () => {
        const b = svDayBounds(utc('2026-12-14T03:00:00Z'), 0);
        expect(b).toEqual({ start: '2026-12-13T06:00:00.000Z', end: '2026-12-14T05:59:59.999Z' });
    });
    it('borde 00:00 SV exacto pertenece al dia nuevo', () => {
        expect(svDayBounds(utc('2026-12-14T06:00:00Z'), 0).start).toBe('2026-12-14T06:00:00.000Z');
    });
    it('borde 18:00 SV (00:00Z) sigue siendo el mismo dia SV', () => {
        expect(svDayBounds(utc('2026-12-14T00:00:00Z'), 0)).toEqual({
            start: '2026-12-13T06:00:00.000Z', end: '2026-12-14T05:59:59.999Z',
        });
    });
    it('borde 23:59 SV', () => {
        expect(svDayBounds(utc('2026-12-14T05:59:00Z'), 0).start).toBe('2026-12-13T06:00:00.000Z');
    });
    it('daysAgo=1 es ayer', () => {
        expect(svDayBounds(utc('2026-12-14T15:00:00Z'), 1)).toEqual({
            start: '2026-12-13T06:00:00.000Z', end: '2026-12-14T05:59:59.999Z',
        });
    });
    it('cruza mes con daysAgo', () => {
        expect(svDayBounds(utc('2026-12-02T15:00:00Z'), 3).start).toBe('2026-11-29T06:00:00.000Z');
    });
});

describe('svMonthBounds (mes calendario SV, fechas YYYY-MM-DD)', () => {
    it('21:00 SV del 31 dic (03:00Z del 1 ene) sigue siendo diciembre', () => {
        expect(svMonthBounds(utc('2027-01-01T03:00:00Z'))).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    });
    it('05:59:59Z del 1 ene = 23:59 SV del 31 dic: diciembre; 06:00Z ya es enero', () => {
        expect(svMonthBounds(utc('2027-01-01T05:59:59Z'))).toEqual({ start: '2026-12-01', end: '2026-12-31' });
        expect(svMonthBounds(utc('2027-01-01T06:00:00Z'))).toEqual({ start: '2027-01-01', end: '2027-01-31' });
    });
    it('febrero: bisiesto 29 dias, no bisiesto 28', () => {
        expect(svMonthBounds(utc('2028-02-15T15:00:00Z'))).toEqual({ start: '2028-02-01', end: '2028-02-29' });
        expect(svMonthBounds(utc('2027-02-15T15:00:00Z'))).toEqual({ start: '2027-02-01', end: '2027-02-28' });
    });
    it('mes de 30 dias', () => {
        expect(svMonthBounds(utc('2026-11-10T15:00:00Z'))).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    });
});
