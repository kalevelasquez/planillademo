/**
 * supabase/functions/_shared/whatsappUnits.ts
 * Unidades de venta del bot (design D8). Lista cerrada, MISMO orden que el CHECK SQL y que
 * `src/config/saleUnits.ts` (espejo UI). Singular/plural en espanol.
 */

export const SALE_UNITS = ['caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena'] as const;
export type SaleUnit = (typeof SALE_UNITS)[number];
export const DEFAULT_SALE_UNIT: SaleUnit = 'unidad';

const PLURALS: Record<SaleUnit, string> = {
    caja: 'cajas', bolsa: 'bolsas', unidad: 'unidades', libra: 'libras', saco: 'sacos', docena: 'docenas',
};

/** Desconocida / vacia / null -> 'unidad'. */
export function normalizeSaleUnit(raw: string | null | undefined): SaleUnit {
    const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return (SALE_UNITS as readonly string[]).includes(v) ? (v as SaleUnit) : DEFAULT_SALE_UNIT;
}

/** Singular para 1, plural en los demas casos. */
export function unitLabel(unit: string | null | undefined, quantity: number): string {
    const u = normalizeSaleUnit(unit);
    return quantity === 1 ? u : PLURALS[u];
}

/** "1 caja", "3 cajas". */
export function formatQuantity(quantity: number, unit: string | null | undefined): string {
    return `${quantity} ${unitLabel(unit, quantity)}`;
}
