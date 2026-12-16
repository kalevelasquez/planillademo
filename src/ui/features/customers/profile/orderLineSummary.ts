export interface SummaryLine {
    quantity: number;
    product_id?: string;
    products?: { name: string; caliber?: string | null; quality?: string | null } | null;
}

/** Identidad de producto: nombre/calibre/calidad sin caja ni espacios; sin embed cae al `product_id` (D8). */
const productKey = (line: SummaryLine, index: number): string => {
    const p = line.products;
    if (p) return [p.name, p.caliber, p.quality].map(v => (v ?? '').trim().toLowerCase()).join('|');
    return `id:${line.product_id ?? `#${index}`}`;
};

/** "N productos · M cajas": productos distintos (varios lotes del mismo producto cuentan uno) y suma de cantidades. */
export function summarizeLines(items: SummaryLine[]): { products: number; boxes: number } {
    const keys = new Set(items.map(productKey));
    const boxes = items.reduce((sum, line) => sum + (line.quantity || 0), 0);
    return { products: keys.size, boxes };
}
