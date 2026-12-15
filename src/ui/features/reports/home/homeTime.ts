/**
 * Reglas de tiempo del Inicio. Los helpers SV puros (`svParts`, `svDayBounds`...) viven en `src/utils/svTime`
 * (los usan servicios) y se re-exportan aqui para que la UI siga importando de `home/homeTime`.
 */
import { DAY_MS, svDayBounds, svMidnightMs, svParts, svShift, type TimeRange } from '../../../../utils/svTime';

export { SV_OFFSET_MS, svParts, svDayBounds, type SvParts, type TimeRange } from '../../../../utils/svTime';

export type GreetingKind = 'morning' | 'afternoon' | 'night';

/** Ventana rodante de `days` dias SV que termina hoy (inclusive) y la ventana de los `days` dias previos. */
export function periodWindow(now: Date, days: number): { current: TimeRange; previous: TimeRange } {
    return {
        current: { start: svDayBounds(now, days - 1).start, end: svDayBounds(now, 0).end },
        previous: { start: svDayBounds(now, 2 * days - 1).start, end: svDayBounds(now, days).end },
    };
}

/** 05:00-11:59 manana, 12:00-18:59 tarde, resto noche. */
export function greetingFor(svHour: number): GreetingKind {
    if (svHour >= 5 && svHour < 12) return 'morning';
    if (svHour >= 12 && svHour < 19) return 'afternoon';
    return 'night';
}

/** Dias calendario SV entre `iso` y `now` (0 = hoy). Fechas futuras se acotan a 0. */
export function relativeDays(iso: string, now: Date): number {
    const todayStart = svMidnightMs(now, 0);
    const thenStart = svMidnightMs(new Date(iso), 0);
    return Math.max(0, Math.round((todayStart - thenStart) / DAY_MS));
}

/**
 * Fecha larga SV localizada, primera letra en mayuscula, como el PDF: es "Lunes 14 de diciembre de 2026"
 * (sin coma tras el dia de la semana), en "Monday, December 14, 2026".
 */
export function formatSvDateLine(now: Date, lang: string): string {
    const text = new Intl.DateTimeFormat(lang, {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(svShift(now));
    const line = lang.startsWith('es') ? text.replace(',', '') : text;
    return line.charAt(0).toLocaleUpperCase(lang) + line.slice(1);
}

/**
 * Hora SV de 12 horas como el PDF: es "1:16 p. m.", en "1:16 PM". Manual (no `Intl`) para que el texto no
 * dependa de la version de ICU (espacios finos).
 */
export function formatSvClock12(date: Date, lang: string): string {
    const { hour, minute } = svParts(date);
    const pm = hour >= 12;
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    const marker = lang.startsWith('es') ? (pm ? 'p. m.' : 'a. m.') : (pm ? 'PM' : 'AM');
    return `${h12}:${String(minute).padStart(2, '0')} ${marker}`;
}

/** Hora de 12 horas (1-12) de un instante SV; es el `count` que elige "a la" (1) vs "a las". */
export const svHour12 = (date: Date): number => (svParts(date).hour % 12) || 12;
