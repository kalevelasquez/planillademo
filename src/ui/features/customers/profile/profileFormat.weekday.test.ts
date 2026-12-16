import { describe, it, expect } from 'vitest';
import { weekdayName } from './profileFormat';

describe('weekdayName', () => {
    it('0 = domingo ... 6 = sabado en espanol', () => {
        expect(weekdayName(0, 'es')).toBe('domingo');
        expect(weekdayName(2, 'es')).toBe('martes');
        expect(weekdayName(6, 'es')).toBe('sábado');
    });
    it('respeta el idioma', () => {
        expect(weekdayName(1, 'en')).toBe('Monday');
    });
});
