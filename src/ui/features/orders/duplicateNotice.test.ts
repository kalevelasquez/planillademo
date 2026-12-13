import { describe, it, expect, vi } from 'vitest';
import { formatSkippedItems, buildDuplicateNotice } from './duplicateNotice';

const t = vi.fn((key: string, opts?: Record<string, unknown>) => `${key}|${opts?.count ?? ''}|${opts?.items ?? ''}`);

describe('duplicateNotice (AOD)', () => {
    it('formatSkippedItems lista nombre con calibre y calidad cuando existen', () => {
        expect(formatSkippedItems([
            { name: 'Manzana', caliber: 'C1', quality: 'Q1' },
            { name: 'Kiwi', caliber: null, quality: null },
        ])).toBe('Manzana (C1 / Q1), Kiwi');
    });

    it('sin omitidos no hay aviso', () => {
        expect(buildDuplicateNotice(t as never, { addedCount: 2, skipped: [] })).toBeNull();
    });

    it('parcial: advertencia con la cuenta y la lista', () => {
        const n = buildDuplicateNotice(t as never, { addedCount: 2, skipped: [{ name: 'Kiwi', caliber: null, quality: null }] });
        expect(n).toEqual({ type: 'warning', message: 'orders.duplicate_skipped|1|Kiwi' });
    });

    it('ninguno disponible: error con la lista completa', () => {
        const n = buildDuplicateNotice(t as never, {
            addedCount: 0,
            skipped: [{ name: 'Uva', caliber: null, quality: null }, { name: 'Pera', caliber: 'C2', quality: null }],
        });
        expect(n).toEqual({ type: 'error', message: 'orders.duplicate_none_available|2|Uva, Pera (C2)' });
    });
});
