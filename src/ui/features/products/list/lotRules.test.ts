import { describe, it, expect } from 'vitest';
import { statusAfterStockEdit, toggleTargetStatus, canDarDeBaja, applyGroupImage, applyGroupUnit } from './lotRules';

describe('applyGroupUnit', () => {
    const p = (id: string, name: string, caliber: string, quality: string, sale_unit: string | null = null) =>
        ({ id, name, caliber, quality, sale_unit });

    it('patches the product and every lot sharing name (trim/case-insensitive) + caliber + quality', () => {
        const rows = [
            p('1', 'Manzana', '100S', 'PRIMERA'),
            p('2', '  MANZANA ', '100S', 'PRIMERA', 'caja'),
            p('3', 'Manzana', '120S', 'PRIMERA', 'caja'),
            p('4', 'Pera', '100S', 'PRIMERA'),
        ];
        const out = applyGroupUnit(rows, rows[0], 'saco');
        expect(out.map(r => r.sale_unit)).toEqual(['saco', 'saco', 'caja', null]);
    });

    it('supports clearing the override (null) and does not mutate the input', () => {
        const rows = [p('1', 'A', 'c', 'q', 'caja'), p('2', 'A', 'c', 'q', 'caja')];
        expect(applyGroupUnit(rows, rows[1], null).map(r => r.sale_unit)).toEqual([null, null]);
        expect(rows[0].sale_unit).toBe('caja');
    });
});

describe('statusAfterStockEdit', () => {
    it('unavailable stays unavailable', () => {
        expect(statusAfterStockEdit('unavailable')).toBe('unavailable');
    });
    it.each(['active', 'incomplete'] as const)('%s becomes active', (s) => {
        expect(statusAfterStockEdit(s)).toBe('active');
    });
});

describe('toggleTargetStatus (characterized: Dar de baja / Reactivar)', () => {
    it('active -> unavailable (baja)', () => {
        expect(toggleTargetStatus('active')).toBe('unavailable');
    });
    it('incomplete -> unavailable (baja)', () => {
        expect(toggleTargetStatus('incomplete')).toBe('unavailable');
    });
    it('unavailable -> ALWAYS active (never restores the prior status)', () => {
        expect(toggleTargetStatus('unavailable')).toBe('active');
    });
});

describe('canDarDeBaja', () => {
    it('true for active/incomplete, false for unavailable (shows Reactivar)', () => {
        expect(canDarDeBaja('active')).toBe(true);
        expect(canDarDeBaja('incomplete')).toBe(true);
        expect(canDarDeBaja('unavailable')).toBe(false);
    });
});

describe('applyGroupImage', () => {
    const p = (id: string, name: string, caliber: string, quality: string, image_url: string | null = null) =>
        ({ id, name, caliber, quality, image_url });

    it('patches the product and every lot sharing name (trim/case-insensitive) + caliber + quality', () => {
        const rows = [
            p('1', 'Manzana', '100S', 'PRIMERA'),
            p('2', '  MANZANA ', '100S', 'PRIMERA'),
            p('3', 'Manzana', '120S', 'PRIMERA'),
            p('4', 'Manzana', '100S', 'SEGUNDA'),
            p('5', 'Pera', '100S', 'PRIMERA'),
        ];
        const out = applyGroupImage(rows, rows[0], 'http://img/x.png');
        expect(out.map(r => r.image_url)).toEqual(['http://img/x.png', 'http://img/x.png', null, null, null]);
    });

    it('patches the product itself even if it is not in the group keys, and supports removal (null)', () => {
        const rows = [p('1', 'A', 'c', 'q', 'old'), p('2', 'A', 'c', 'q', 'old')];
        expect(applyGroupImage(rows, rows[1], null).map(r => r.image_url)).toEqual([null, null]);
    });

    it('does not mutate the input and keeps other fields', () => {
        const rows = [p('1', 'A', 'c', 'q')];
        const out = applyGroupImage(rows, rows[0], 'u');
        expect(rows[0].image_url).toBeNull();
        expect(out[0]).toMatchObject({ id: '1', name: 'A', image_url: 'u' });
    });
});
