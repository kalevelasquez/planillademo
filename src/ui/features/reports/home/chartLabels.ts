import type { SalesPeriod } from './useSalesPanel';

/**
 * "14 dic" / "Dec 14" a partir de `fullDate` ('YYYY-MM-DD') del RPC, via Intl (el `to_char` del RPC ignora el idioma).
 * Es una fecha de calendario pura: se formatea en UTC para no depender de la zona del navegador.
 */
export function chartDayLabel(fullDate: string, lang: string): string {
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${fullDate}T00:00:00Z`));
}

/** Separacion aproximada (en dias) entre ticks del eje X: 7 -> cada dia, 30 -> cada 5, 90 -> cada 15. */
const TICK_STEP: Record<SalesPeriod, number> = { 7: 1, 30: 5, 90: 15 };

/**
 * Ticks del eje X como valores de `fullDate`: SIEMPRE incluye el primer y el ultimo punto (el ultimo es "Hoy") y el
 * resto queda repartido parejo (un `interval` fijo de recharts podia dejar fuera el ultimo). Sin duplicados.
 */
export function chartTicks(fullDates: string[], days: SalesPeriod): string[] {
    const last = fullDates.length - 1;
    if (last < 0) return [];
    const segments = Math.max(1, Math.round(last / TICK_STEP[days]));
    const indices = Array.from({ length: segments + 1 }, (_, i) => Math.round((i * last) / segments));
    return [...new Set(indices)].map(i => fullDates[i]);
}
