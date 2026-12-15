/**
 * Reglas puras del inventario por lote (R4a): KPIs globales, barra de stock y dias en bodega.
 * Sin Date.now(): `today` se inyecta.
 */
import { AGED_LOT_DAYS } from '../../../../config/constants';
import { isLowStock } from '../../../../utils/stockUtils';

/** Fila minima del resumen (`productService.getInventorySummary`). */
export interface SummaryRow {
    id: string;
    status?: 'active' | 'incomplete' | 'unavailable';
    available_quantity: number;
    price: number;
    entry_date: string | null;
    category_id: string | null;
}

export interface InventoryKpis {
    stockTotal: number;
    lotCount: number;
    value: number;
    lowStock: number;
    aged: number;
}

export interface InventorySummary {
    kpis: InventoryKpis;
    /** Lotes por category_id. Las filas sin categoria solo cuentan en `kpis.lotCount` ("Todos"). */
    countsByCategory: Record<string, number>;
    maxStock: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Dias enteros entre `entry` (DATE `YYYY-MM-DD`, interpretado como fecha LOCAL, no medianoche UTC) y `today`.
 * `null`/invalida -> null. Fechas futuras -> 0.
 */
export const daysInStorage = (entry: string | null | undefined, today: Date): number | null => {
    if (!entry) return null;
    const m = ISO_DATE.exec(entry);
    if (!m) return null;
    const entryMidnight = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (Number.isNaN(entryMidnight.getTime())) return null;
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    // round: absorbe el salto de hora (DST) entre ambas medianoches locales.
    return Math.max(0, Math.round((todayMidnight.getTime() - entryMidnight.getTime()) / DAY_MS));
};

/** Proporcion de la barra: clamp(qty, 0) / max en [0, 1]; max <= 0 -> 0. */
export const stockBarRatio = (qty: number, max: number): number => {
    if (!(max > 0)) return 0;
    return Math.min(1, Math.max(0, qty) / max);
};

export const computeInventorySummary = (rows: SummaryRow[], today: Date): InventorySummary => {
    const kpis: InventoryKpis = { stockTotal: 0, lotCount: 0, value: 0, lowStock: 0, aged: 0 };
    const countsByCategory: Record<string, number> = {};
    let maxStock = 0;

    for (const r of rows) {
        if (r.status === 'unavailable') continue;
        const qty = Math.max(0, Number(r.available_quantity) || 0);
        const price = Number(r.price) || 0;

        kpis.lotCount += 1;
        kpis.stockTotal += qty;
        kpis.value += qty * price;
        if (isLowStock(qty)) kpis.lowStock += 1;
        const days = daysInStorage(r.entry_date, today);
        if (days !== null && days >= AGED_LOT_DAYS && qty > 0) kpis.aged += 1;

        if (r.category_id) countsByCategory[r.category_id] = (countsByCategory[r.category_id] ?? 0) + 1;
        if (qty > maxStock) maxStock = qty;
    }

    return { kpis, countsByCategory, maxStock };
};
