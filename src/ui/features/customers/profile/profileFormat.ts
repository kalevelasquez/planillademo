import type { Customer } from '../../../../services/customerService';
import { svShift } from '../../../../utils/svTime';

export { isUuid } from '../../../../utils/uuid';

const clean = (v: string | null | undefined): string | null => {
    const t = (v ?? '').trim();
    return t === '' ? null : t;
};

/** Direccion del encabezado: municipio, si no departamento (primary; null => "Sin direccion"); direccion completa debajo. */
export function addressLines(c: Pick<Customer, 'municipality' | 'department' | 'address'>): { primary: string | null; secondary: string | null } {
    return { primary: clean(c.municipality) ?? clean(c.department), secondary: clean(c.address) };
}

/** Formatea en el calendario SV (el instante se desplaza a SV y se formatea como UTC). */
const formatSv = (iso: string, lang: string, options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat(lang, { ...options, timeZone: 'UTC' }).format(svShift(new Date(iso)));

/** "marzo de 2026" / "March 2026" (mes SV) para "Cliente desde". */
export const formatMonthYear = (iso: string, lang: string): string => formatSv(iso, lang, { month: 'long', year: 'numeric' });

/** Nombre del dia de la semana (0 = domingo, convencion de `customerKpis`). 2023-01-01 fue domingo. */
export const weekdayName = (weekday: number, lang: string): string =>
    new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + weekday)));

/** "24 nov" / "Nov 24" (con anio opcional) en fecha SV. */
export const formatSvShortDate = (iso: string, lang: string, withYear = false): string =>
    formatSv(iso, lang, withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
