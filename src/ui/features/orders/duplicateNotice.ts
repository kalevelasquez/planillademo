import type { TFunction } from 'i18next';
import type { DuplicateResult, SkippedItem } from '../../../store/orderStore';

/** "Manzana (C1 / Q1), Kiwi": nombre con calibre/calidad cuando existen. */
export function formatSkippedItems(skipped: SkippedItem[]): string {
    return skipped
        .map(s => {
            const detail = [s.caliber, s.quality].filter(Boolean).join(' / ');
            return detail ? `${s.name} (${detail})` : s.name;
        })
        .join(', ');
}

export interface DuplicateNotice {
    type: 'warning' | 'error';
    message: string;
}

/**
 * Aviso para el admin tras duplicar un pedido (AOD): nunca se descartan items en silencio.
 * null = todo se agrego. 'error' = ninguno disponible (no se creo el borrador).
 */
export function buildDuplicateNotice(t: TFunction, result: DuplicateResult | null): DuplicateNotice | null {
    if (!result || result.skipped.length === 0) return null;
    const params = { count: result.skipped.length, items: formatSkippedItems(result.skipped) };
    return result.addedCount === 0
        ? { type: 'error', message: t('orders.duplicate_none_available', params) }
        : { type: 'warning', message: t('orders.duplicate_skipped', params) };
}
