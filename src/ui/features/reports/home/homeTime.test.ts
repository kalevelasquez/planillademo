import { describe, it, expect } from 'vitest';
import { svParts, svDayBounds, periodWindow, greetingFor, relativeDays, formatSvDateLine, formatSvClock12 } from './homeTime';

const utc = (s: string) => new Date(s);

describe('re-export de helpers SV (viven en utils/svTime)', () => {
    it('svParts y svDayBounds siguen importables desde homeTime', () => {
        expect(svParts(utc('2026-12-14T15:00:00Z'))).toMatchObject({ day: 14, hour: 9 });
        expect(svDayBounds(utc('2026-12-14T15:00:00Z'), 0).start).toBe('2026-12-14T06:00:00.000Z');
    });
});

describe('periodWindow', () => {
    it('7 dias: actual desde 8 dic 00:00 SV; anterior 1-7 dic; ambos terminan 1 ms antes de la medianoche', () => {
        const w = periodWindow(utc('2026-12-14T15:00:00Z'), 7);
        expect(w.current).toEqual({ start: '2026-12-08T06:00:00.000Z', end: '2026-12-15T05:59:59.999Z' });
        expect(w.previous).toEqual({ start: '2026-12-01T06:00:00.000Z', end: '2026-12-08T05:59:59.999Z' });
    });
    it('30 dias', () => {
        const w = periodWindow(utc('2026-12-14T15:00:00Z'), 30);
        expect(w.current.start).toBe('2026-11-15T06:00:00.000Z');
        expect(w.previous).toEqual({ start: '2026-10-16T06:00:00.000Z', end: '2026-11-15T05:59:59.999Z' });
    });
    it('90 dias', () => {
        const w = periodWindow(utc('2026-12-14T15:00:00Z'), 90);
        expect(w.current.start).toBe('2026-09-16T06:00:00.000Z');
        expect(w.previous.start).toBe('2026-06-18T06:00:00.000Z');
        expect(w.previous.end).toBe('2026-09-16T05:59:59.999Z');
    });
});

describe('greetingFor (hora SV)', () => {
    it.each([[4, 'night'], [5, 'morning'], [11, 'morning'], [12, 'afternoon'], [18, 'afternoon'], [19, 'night'], [0, 'night'], [23, 'night']] as const)(
        'hora %i -> %s', (h, k) => { expect(greetingFor(h)).toBe(k); },
    );
});

describe('relativeDays (dias calendario SV)', () => {
    const now = utc('2026-12-14T15:00:00Z'); // 14 dic 09:00 SV
    it('7 dic 20:00 SV -> 7', () => { expect(relativeDays('2026-12-08T02:00:00Z', now)).toBe(7); });
    it('hoy -> 0', () => { expect(relativeDays('2026-12-14T07:00:00Z', now)).toBe(0); });
    it('ayer 23:59 SV (aunque pasen < 24 h) -> 1', () => { expect(relativeDays('2026-12-14T05:59:00Z', now)).toBe(1); });
    it('futuro se acota a 0', () => { expect(relativeDays('2026-12-20T00:00:00Z', now)).toBe(0); });
});

describe('formatSvDateLine', () => {
    it('es: usa fecha SV, no la del dispositivo', () => {
        expect(formatSvDateLine(utc('2026-12-15T02:00:00Z'), 'es')).toBe('Lunes 14 de diciembre de 2026');
    });
    it('es: capitalizada y SIN coma tras el dia de la semana (como el PDF)', () => {
        expect(formatSvDateLine(utc('2026-12-14T15:00:00Z'), 'es')).toBe('Lunes 14 de diciembre de 2026');
        expect(formatSvDateLine(utc('2026-12-19T15:00:00Z'), 'es')).toBe('Sábado 19 de diciembre de 2026');
    });
    it('en: con coma', () => {
        expect(formatSvDateLine(utc('2026-12-14T15:00:00Z'), 'en')).toBe('Monday, December 14, 2026');
    });
});

describe('formatSvClock12', () => {
    it('es: 12 horas SV con "a. m."/"p. m."', () => {
        expect(formatSvClock12(utc('2026-12-14T19:16:00Z'), 'es')).toBe('1:16 p. m.'); // 13:16 SV
        expect(formatSvClock12(utc('2026-12-14T15:05:00Z'), 'es')).toBe('9:05 a. m.');
    });

    it('en: 12 horas SV con AM/PM', () => {
        expect(formatSvClock12(utc('2026-12-14T19:16:00Z'), 'en')).toBe('1:16 PM');
        expect(formatSvClock12(utc('2026-12-14T15:05:00Z'), 'en')).toBe('9:05 AM');
    });

    it('bordes: medianoche es 12:xx a. m. y mediodia 12:xx p. m.', () => {
        expect(formatSvClock12(utc('2026-12-14T06:07:00Z'), 'es')).toBe('12:07 a. m.'); // 00:07 SV
        expect(formatSvClock12(utc('2026-12-14T18:00:00Z'), 'en')).toBe('12:00 PM'); // 12:00 SV
    });
});
