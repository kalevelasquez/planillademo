import { DAY_MS, SV_OFFSET_MS } from '../../../../utils/svTime';

/** Minimo de pedidos y de dias de compra distintos para calcular la cadencia (ACP-05). */
const MIN_ORDERS_FOR_CADENCE = 3;
const MIN_DAYS_FOR_CADENCE = 3;

export interface SaleFact {
    created_at: string;
    total_amount: number;
}

export interface CustomerKpis {
    totalAmount: number;
    saleCount: number;
    /** Cada `days` dias; `weekday` 0=domingo (SV) solo si hay un unico dia mas frecuente. null = datos insuficientes. */
    cadence: { days: number; weekday: number | null } | null;
    lastSale: { iso: string; daysAgo: number } | null;
}

/** Numero de dia de calendario SV (dias desde 1970-01-01 SV) de un instante. */
const svDayNumber = (ms: number): number => Math.floor((ms + SV_OFFSET_MS) / DAY_MS);

/** 0=domingo ... 6=sabado del dia SV numerado (el dia 0, 1970-01-01, fue jueves). */
const weekdayOf = (dayNumber: number): number => new Date(dayNumber * DAY_MS).getUTCDay();

const median = (sorted: number[]): number => {
    const mid = sorted.length / 2;
    return sorted.length % 2 === 1 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Dia de la semana unico mas frecuente entre las jornadas de compra; empate => null. */
const usualWeekday = (days: number[]): number | null => {
    const counts = new Map<number, number>();
    for (const d of days) counts.set(weekdayOf(d), (counts.get(weekdayOf(d)) ?? 0) + 1);
    const top = Math.max(...counts.values());
    const winners = [...counts].filter(([, n]) => n === top);
    return winners.length === 1 ? winners[0][0] : null;
};

/**
 * KPIs de compra de un cliente a partir de sus pedidos de venta (D2). Pura, con `now` inyectado.
 * La cadencia es la mediana (redondeada, minimo 1) de las brechas entre dias de compra SV distintos:
 * varios pedidos el mismo dia son una sola compra (D7).
 */
export function buildCustomerKpis(facts: SaleFact[], now: Date): CustomerKpis {
    if (facts.length === 0) return { totalAmount: 0, saleCount: 0, cadence: null, lastSale: null };

    const totalAmount = facts.reduce((sum, fact) => sum + (fact.total_amount || 0), 0);
    const times = facts.map(fact => ({ iso: fact.created_at, ms: new Date(fact.created_at).getTime() }));

    const latest = times.reduce((a, b) => (b.ms > a.ms ? b : a));
    const lastSale = { iso: latest.iso, daysAgo: Math.max(0, svDayNumber(now.getTime()) - svDayNumber(latest.ms)) };

    const days = [...new Set(times.map(t => svDayNumber(t.ms)))].sort((a, b) => a - b);
    let cadence: CustomerKpis['cadence'] = null;
    if (facts.length >= MIN_ORDERS_FOR_CADENCE && days.length >= MIN_DAYS_FOR_CADENCE) {
        const gaps = days.slice(1).map((d, i) => d - days[i]).sort((a, b) => a - b);
        cadence = { days: Math.max(1, Math.round(median(gaps))), weekday: usualWeekday(days) };
    }

    return { totalAmount, saleCount: facts.length, cadence, lastSale };
}
