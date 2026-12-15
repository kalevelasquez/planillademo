import type { SalesTrendPoint } from '../../../../services/reportService';

export type PeriodDelta =
    | { kind: 'pct'; value: number }
    | { kind: 'no-previous' }
    | { kind: 'no-sales' };

export interface PeriodSummary {
    current: number;
    previous: number;
    delta: PeriodDelta;
}

const toCents = (n: number): number => Math.round(n * 100) / 100;
const toTenths = (n: number): number => Math.round(n * 10) / 10;

/**
 * Totales del periodo actual y del anterior a partir de la serie del RPC `get_sales_trend(N)`.
 * El delta nunca inventa un +100%: sin periodo previo es `no-previous`, y sin ventas en ambos `no-sales`.
 */
export function periodSummary(points: Pick<SalesTrendPoint, 'current' | 'previous'>[]): PeriodSummary {
    const current = toCents(points.reduce((acc, p) => acc + p.current, 0));
    const previous = toCents(points.reduce((acc, p) => acc + p.previous, 0));
    if (previous > 0) return { current, previous, delta: { kind: 'pct', value: toTenths(((current - previous) / previous) * 100) } };
    return { current, previous, delta: { kind: current > 0 ? 'no-previous' : 'no-sales' } };
}
