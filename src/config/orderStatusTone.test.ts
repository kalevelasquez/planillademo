import { describe, it, expect } from 'vitest';
import { getOrderStatusTone, STATUS_TONE_CLASSES, type StatusTone } from './orderStatusTone';
import { ORDER_STATUS, ORDER_STATUS_CONFIG } from './constants';

describe('getOrderStatusTone', () => {
    it.each([
        ['Pending', 'pending'],
        ['Approved', 'approved'],
        ['In Preparation', 'preparing'],
        ['Delivered', 'ok'],
        ['Available', 'ok'],
        ['Cancelled', 'alert'],
        ['alert', 'alert'],
        ['Draft', 'neutral'],
    ])('%s -> %s', (status, tone) => expect(getOrderStatusTone(status)).toBe(tone));

    it('es case-insensitive', () => {
        expect(getOrderStatusTone('pending')).toBe('pending');
        expect(getOrderStatusTone('IN PREPARATION')).toBe('preparing');
    });

    it('desconocido / vacio / nullish -> neutral sin lanzar', () => {
        expect(getOrderStatusTone('???')).toBe('neutral');
        expect(getOrderStatusTone('')).toBe('neutral');
        expect(getOrderStatusTone(undefined)).toBe('neutral');
        expect(getOrderStatusTone(null)).toBe('neutral');
    });
});

describe('STATUS_TONE_CLASSES', () => {
    const tones: StatusTone[] = ['pending', 'approved', 'preparing', 'ok', 'alert', 'neutral'];
    it.each(tones)('%s tiene bg/fg/border/dot literales', (tone) => {
        const c = STATUS_TONE_CLASSES[tone];
        expect(c.bg).toMatch(/^bg-\S+$/);
        expect(c.fg).toMatch(/^text-\S+$/);
        expect(c.border).toMatch(/^border-\S+$/);
        expect(c.dot).toMatch(/^bg-\S+$/);
    });

    it('usa los tokens de estado nuevos', () => {
        expect(STATUS_TONE_CLASSES.pending.bg).toBe('bg-status-pending-bg');
        expect(STATUS_TONE_CLASSES.pending.fg).toBe('text-status-pending-fg');
        expect(STATUS_TONE_CLASSES.preparing.bg).toBe('bg-status-preparing-bg');
    });
});

describe('ORDER_STATUS_CONFIG derivado', () => {
    it('conserva claves y campos que lee DispatcherDashboard', () => {
        expect(Object.keys(ORDER_STATUS_CONFIG).sort()).toEqual(Object.values(ORDER_STATUS).sort());
        for (const cfg of Object.values(ORDER_STATUS_CONFIG)) {
            expect(Object.keys(cfg).sort()).toEqual(['activeBorder', 'chipBg', 'chipText', 'label']);
        }
    });

    it('conserva las etiquetas', () => {
        expect(ORDER_STATUS_CONFIG[ORDER_STATUS.PENDING].label).toBe('Por aprobar');
        expect(ORDER_STATUS_CONFIG[ORDER_STATUS.IN_PREPARATION].label).toBe('En Preparación');
    });

    it('chipText.replace(text-,bg-) existe como dot literal de la tonalidad', () => {
        const cfg = ORDER_STATUS_CONFIG[ORDER_STATUS.PENDING];
        expect(cfg.chipText.replace('text-', 'bg-')).toBe(STATUS_TONE_CLASSES.pending.dot);
    });

    it('Pending y In Preparation difieren', () => {
        expect(ORDER_STATUS_CONFIG[ORDER_STATUS.PENDING].chipBg).not.toBe(ORDER_STATUS_CONFIG[ORDER_STATUS.IN_PREPARATION].chipBg);
    });
});
