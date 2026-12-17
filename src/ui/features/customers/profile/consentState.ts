import type { ConsentCategory, ConsentRow } from '../../../../services/whatsappConsentService';

export type CurrentConsentStatus = 'opted_in' | 'opted_out' | 'minimal' | 'none';

export interface CurrentConsent {
    status: CurrentConsentStatus;
    /** Fila que determina el estado (la mas reciente de la categoria), o null si no hay registro. */
    row: ConsentRow | null;
}

const newer = (a: ConsentRow, b: ConsentRow) => Date.parse(a.createdAt) > Date.parse(b.createdAt);

/** Estado vigente por categoria: gana la fila mas reciente (en empate, la primera de la entrada). */
export function deriveCurrentConsent(rows: readonly ConsentRow[]): Record<ConsentCategory, CurrentConsent> {
    const latest: Record<ConsentCategory, ConsentRow | null> = { marketing: null, utility: null };
    for (const r of rows) {
        const cur = latest[r.category];
        if (!cur || newer(r, cur)) latest[r.category] = r;
    }
    const toState = (row: ConsentRow | null, empty: CurrentConsentStatus): CurrentConsent => ({ status: row ? row.status : empty, row });
    // Sin fila de utility el nivel efectivo es minimal (decision 2b); marketing sin fila sigue siendo "sin registro".
    return { marketing: toState(latest.marketing, 'none'), utility: toState(latest.utility, 'minimal') };
}
