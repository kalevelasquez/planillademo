import { describe, it, expect } from 'vitest';
import { DEFAULT_SALE_UNIT, SALE_UNITS, isSaleUnit, saleUnitLabelKey } from './saleUnits';
import es from '../../public/locales/es/common.json';
import en from '../../public/locales/en/common.json';

describe('saleUnits', () => {
    it('same codes and order as the SQL CHECK and the bot whatsappUnits.ts', () => {
        expect([...SALE_UNITS]).toEqual(['caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena']);
    });

    it('default unit is unidad and belongs to the list', () => {
        expect(DEFAULT_SALE_UNIT).toBe('unidad');
        expect(SALE_UNITS).toContain(DEFAULT_SALE_UNIT);
    });

    it('isSaleUnit accepts only the closed list', () => {
        expect(isSaleUnit('libra')).toBe(true);
        expect(isSaleUnit('kilo')).toBe(false);
        expect(isSaleUnit(null)).toBe(false);
        expect(isSaleUnit(undefined)).toBe(false);
    });

    it('label key helper points at saleUnits.<code>', () => {
        expect(saleUnitLabelKey('caja')).toBe('saleUnits.caja');
    });

    it.each(SALE_UNITS)('es and en define a label for %s', (unit) => {
        const esLabel = (es as unknown as { saleUnits: Record<string, string> }).saleUnits[unit];
        const enLabel = (en as unknown as { saleUnits: Record<string, string> }).saleUnits[unit];
        expect(esLabel).toBeTruthy();
        expect(enLabel).toBeTruthy();
    });
});
