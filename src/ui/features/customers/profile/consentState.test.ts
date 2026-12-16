import { describe, expect, it } from 'vitest';
import { deriveCurrentConsent } from './consentState';
import type { ConsentRow } from '../../../../services/whatsappConsentService';

const r = (over: Partial<ConsentRow>): ConsentRow => ({
    id: 'x', customerId: 'c', category: 'marketing', status: 'opted_in', source: 'chat', note: null, createdAt: '2026-12-01T10:00:00Z', ...over,
});

describe('deriveCurrentConsent', () => {
    it('sin filas -> none para ambas categorias', () => {
        expect(deriveCurrentConsent([])).toEqual({ marketing: { status: 'none', row: null }, utility: { status: 'none', row: null } });
    });

    it('gana la fila mas reciente por categoria, independiente del orden de entrada', () => {
        const rows = [
            r({ id: 'old', createdAt: '2026-12-01T10:00:00Z', status: 'opted_in' }),
            r({ id: 'new', createdAt: '2026-12-05T10:00:00Z', status: 'opted_out' }),
            r({ id: 'mid', createdAt: '2026-12-03T10:00:00Z', status: 'opted_in' }),
        ];
        const s = deriveCurrentConsent(rows);
        expect(s.marketing.status).toBe('opted_out');
        expect(s.marketing.row?.id).toBe('new');
        expect(s.utility.status).toBe('none');
    });

    it('las categorias son independientes', () => {
        const s = deriveCurrentConsent([
            r({ id: 'm', category: 'marketing', status: 'opted_in' }),
            r({ id: 'u', category: 'utility', status: 'opted_out' }),
        ]);
        expect(s.marketing.status).toBe('opted_in');
        expect(s.utility.status).toBe('opted_out');
    });
});
