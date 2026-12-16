import { describe, it, expect } from 'vitest';
import { formatInt, formatMoney } from './numberFormat';

describe('utils/numberFormat', () => {
    it('formatInt groups thousands per locale and drops decimals', () => {
        expect(formatInt(12400, 'en')).toBe('12,400');
        expect(formatInt(12400.7, 'en')).toBe('12,401');
        expect(formatInt(0, 'en')).toBe('0');
    });

    it('formatMoney prefixes $ and always shows 2 decimals', () => {
        expect(formatMoney(90, 'en')).toBe('$90.00');
        expect(formatMoney(1234.5, 'en')).toBe('$1,234.50');
        expect(formatMoney(0, 'en')).toBe('$0.00');
    });

    it('falls back to a plain number for a nullish/NaN input', () => {
        expect(formatInt(Number.NaN, 'en')).toBe('0');
        expect(formatMoney(Number.NaN, 'en')).toBe('$0.00');
    });
});
