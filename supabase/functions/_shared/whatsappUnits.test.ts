import { describe, expect, it } from 'vitest';
import { DEFAULT_SALE_UNIT, SALE_UNITS, formatQuantity, normalizeSaleUnit, unitLabel } from './whatsappUnits.ts';

describe('whatsappUnits', () => {
    it('lista cerrada en el mismo orden que el CHECK SQL (design D8)', () => {
        expect([...SALE_UNITS]).toEqual(['caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena']);
        expect(DEFAULT_SALE_UNIT).toBe('unidad');
    });

    it.each([
        ['caja', 1, 'caja'], ['caja', 3, 'cajas'], ['bolsa', 1, 'bolsa'], ['bolsa', 2, 'bolsas'],
        ['unidad', 1, 'unidad'], ['unidad', 5, 'unidades'], ['libra', 1, 'libra'], ['libra', 2, 'libras'],
        ['saco', 1, 'saco'], ['saco', 4, 'sacos'], ['docena', 1, 'docena'], ['docena', 2, 'docenas'],
    ])('%s x%i -> %s', (unit, qty, label) => {
        expect(unitLabel(unit, qty)).toBe(label);
    });

    it('formatQuantity: "1 caja", "3 cajas", "2 libras", "1 docena"', () => {
        expect(formatQuantity(1, 'caja')).toBe('1 caja');
        expect(formatQuantity(3, 'caja')).toBe('3 cajas');
        expect(formatQuantity(2, 'libra')).toBe('2 libras');
        expect(formatQuantity(1, 'docena')).toBe('1 docena');
    });

    it('unidad desconocida / null / vacia -> unidad', () => {
        expect(normalizeSaleUnit('kilo')).toBe('unidad');
        expect(normalizeSaleUnit(null)).toBe('unidad');
        expect(normalizeSaleUnit(undefined)).toBe('unidad');
        expect(normalizeSaleUnit('')).toBe('unidad');
        expect(unitLabel('kilo', 2)).toBe('unidades');
        expect(formatQuantity(1, null)).toBe('1 unidad');
    });

    it('acepta mayusculas/espacios', () => {
        expect(normalizeSaleUnit(' Caja ')).toBe('caja');
    });
});
