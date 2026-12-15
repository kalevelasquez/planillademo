const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface Waiting {
    value: number;
    unit: 'min' | 'h' | 'd';
    /** Alerta desde 24 h exactas. */
    overdue: boolean;
}

/** `now` viene del `fetchedAt` de la respuesta (sin `Date.now()` en render). */
export const formatWaiting = (createdAt: string, now: Date): Waiting => {
    const elapsed = Math.max(0, now.getTime() - new Date(createdAt).getTime());
    if (elapsed < HOUR_MS) return { value: Math.floor(elapsed / MINUTE_MS), unit: 'min', overdue: false };
    if (elapsed < DAY_MS) return { value: Math.floor(elapsed / HOUR_MS), unit: 'h', overdue: false };
    return { value: Math.floor(elapsed / DAY_MS), unit: 'd', overdue: true };
};
