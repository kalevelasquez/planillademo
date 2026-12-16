import type { SellerReportItem } from '../../../../services/reportService';

/**
 * Ancho (0-100) de la barra de cada vendedor, relativo al mayor total del periodo. Todo en cero -> 0s.
 * Un total positivo nunca queda invisible: minimo 1% (un total en cero sigue en 0).
 */
export function sellerBarPercents(rows: readonly SellerReportItem[]): number[] {
    const max = rows.reduce((m, r) => Math.max(m, r.total_sales), 0);
    if (max <= 0) return rows.map(() => 0);
    return rows.map(r => (r.total_sales > 0 ? Math.max(1, Math.round((r.total_sales / max) * 100)) : 0));
}
