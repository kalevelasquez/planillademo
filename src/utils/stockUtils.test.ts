import { describe, it, expect } from 'vitest';
import { isLowStock } from './stockUtils';
import { LOW_STOCK_THRESHOLD, AGED_LOT_DAYS } from '../config/constants';

describe('stock thresholds', () => {
    it('exposes the agreed constants', () => {
        expect(LOW_STOCK_THRESHOLD).toBe(40);
        expect(AGED_LOT_DAYS).toBe(24);
    });
});

describe('isLowStock', () => {
    it.each([
        [39, true],
        [40, false],
        [41, false],
        [0, true],
        [-5, true],
        [25, true],
    ])('stock %i -> low=%s', (qty, expected) => {
        expect(isLowStock(qty)).toBe(expected);
    });
});
