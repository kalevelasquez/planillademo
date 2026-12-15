import { describe, it, expect } from 'vitest';
import { formatWaiting } from './orderWaiting';

const NOW = new Date('2026-12-14T12:00:00Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

describe('formatWaiting', () => {
    it.each([
        [0, 0, 'min', false],
        [59, 59, 'min', false],
        [60, 1, 'h', false],
        [23 * 60 + 59, 23, 'h', false],
        [24 * 60, 1, 'd', true],
        [26 * 60, 1, 'd', true],
        [49 * 60, 2, 'd', true],
    ] as const)('%i minutos -> %i %s (overdue %s)', (minutes, value, unit, overdue) => {
        expect(formatWaiting(ago(minutes), NOW)).toEqual({ value, unit, overdue });
    });

    it('fecha futura (reloj desfasado) se trata como 0 min', () => {
        expect(formatWaiting(ago(-5), NOW)).toEqual({ value: 0, unit: 'min', overdue: false });
    });
});
