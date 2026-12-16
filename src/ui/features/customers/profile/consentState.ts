import type { ConsentCategory, ConsentRow } from '../../../../services/whatsappConsentService';

export type CurrentConsentStatus = 'opted_in' | 'opted_out' | 'none';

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
    const toState = (row: ConsentRow | null): CurrentConsent => ({ status: row ? row.status : 'none', row });
    return { marketing: toState(latest.marketing), utility: toState(latest.utility) };
}
