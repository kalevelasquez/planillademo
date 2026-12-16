import { describe, it, expect } from 'vitest';
import { addressLines, isUuid, formatMonthYear, formatSvShortDate } from './profileFormat';

describe('addressLines (ACP-02)', () => {
    it('municipio gana sobre departamento; la direccion completa va en la segunda linea', () => {
        expect(addressLines({ municipality: 'Soyapango', department: 'San Salvador', address: 'Calle 1 #2' }))
            .toEqual({ primary: 'Soyapango', secondary: 'Calle 1 #2' });
    });

    it('sin municipio cae al departamento (escenario La Libertad / Col. Escalon)', () => {
        expect(addressLines({ municipality: null, department: 'La Libertad', address: 'Col. Escalón' }))
            .toEqual({ primary: 'La Libertad', secondary: 'Col. Escalón' });
    });

    it('sin nada: primary null (la UI muestra "Sin direccion"); blancos cuentan como vacio', () => {
        expect(addressLines({ municipality: undefined, department: '  ', address: '' })).toEqual({ primary: null, secondary: null });
        expect(addressLines({ municipality: null, department: null, address: 'Solo calle' })).toEqual({ primary: null, secondary: 'Solo calle' });
    });
});

describe('isUuid', () => {
    it('acepta un uuid v4 en cualquier caja y rechaza el resto', () => {
        expect(isUuid('3f2b8c1e-9d4a-4b6f-8a1c-2e5d7f9a0b3c')).toBe(true);
        expect(isUuid('3F2B8C1E-9D4A-4B6F-8A1C-2E5D7F9A0B3C')).toBe(true);
        expect(isUuid('abc')).toBe(false);
        expect(isUuid('')).toBe(false);
        expect(isUuid('3f2b8c1e-9d4a-4b6f-8a1c-2e5d7f9a0b3cX')).toBe(false);
    });
});

describe('formatMonthYear ("Cliente desde")', () => {
    it('es y en, mes y anio', () => {
        expect(formatMonthYear('2026-03-15T18:00:00Z', 'es')).toBe('marzo de 2026');
        expect(formatMonthYear('2026-03-15T18:00:00Z', 'en')).toBe('March 2026');
    });

    it('usa el mes SV: 01/12 03:00 UTC todavia es noviembre en El Salvador', () => {
        expect(formatMonthYear('2026-12-01T03:00:00Z', 'es')).toBe('noviembre de 2026');
        expect(formatMonthYear('2026-12-01T06:00:00Z', 'es')).toBe('diciembre de 2026');
    });
});

describe('formatSvShortDate', () => {
    it('dia y mes abreviado en es y en; con anio opcional', () => {
        expect(formatSvShortDate('2026-11-24T18:00:00Z', 'es')).toBe('24 nov');
        expect(formatSvShortDate('2026-11-24T18:00:00Z', 'en')).toBe('Nov 24');
        expect(formatSvShortDate('2026-11-24T18:00:00Z', 'es', true)).toBe('24 nov 2026');
    });

    it('fecha en SV: pedido de las 21:00 SV (03:00 UTC del dia siguiente) muestra el dia SV', () => {
        expect(formatSvShortDate('2026-11-25T03:00:00Z', 'es')).toBe('24 nov');
    });
});
