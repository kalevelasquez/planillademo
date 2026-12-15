/**
 * Reglas de tiempo de El Salvador (UTC-6 fijo, sin horario de verano), independientes de la zona del navegador.
 * Funciones puras con `now` inyectado. Las usan servicios y UI (antes vivian en el Inicio).
 */
export const SV_OFFSET_MS = -6 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export interface SvParts {
    year: number;
    /** 1-12 */
    month: number;
    day: number;
    hour: number;
    minute: number;
}

export interface TimeRange {
    start: string;
    end: string;
}

/** `now` desplazado a SV: sus campos UTC son los de calendario/hora SV. */
export const svShift = (now: Date): Date => new Date(now.getTime() + SV_OFFSET_MS);

/** Componentes de calendario/hora de `now` vistos desde SV. */
export function svParts(now: Date): SvParts {
    const s = svShift(now);
    return { year: s.getUTCFullYear(), month: s.getUTCMonth() + 1, day: s.getUTCDate(), hour: s.getUTCHours(), minute: s.getUTCMinutes() };
}

/** Instante (ms UTC) de la medianoche SV del dia `daysAgo` dias antes del dia SV de `now`. */
export const svMidnightMs = (now: Date, daysAgo: number): number => {
    const s = svShift(now);
    return Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() - daysAgo) - SV_OFFSET_MS;
};

/** Limites del dia SV: `end` = siguiente medianoche - 1 ms (inclusivo; coincide con el `BETWEEN` del RPC). */
export function svDayBounds(now: Date, daysAgo = 0): TimeRange {
    return {
        start: new Date(svMidnightMs(now, daysAgo)).toISOString(),
        end: new Date(svMidnightMs(now, daysAgo - 1) - 1).toISOString(),
    };
}
