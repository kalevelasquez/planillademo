import { describe, it, expect } from 'vitest';
import i18next from 'i18next';
import es from '../../../../public/locales/es/common.json';
import en from '../../../../public/locales/en/common.json';

/**
 * Paridad i18n del namespace `dispatch.*` (R3a): todo key usado por el tablero/panel existe en es y en,
 * el ingles es real (sin prefijo "[EN]") y no quedan keys huerfanas en el namespace.
 */

type Tree = { [k: string]: string | Tree };

const flatten = (obj: Tree, path: string[] = []): Record<string, string> =>
    Object.entries(obj).reduce<Record<string, string>>((acc, [k, v]) => {
        if (typeof v === 'string') acc[[...path, k].join('.')] = v;
        else Object.assign(acc, flatten(v, [...path, k]));
        return acc;
    }, {});

const esDispatch = flatten((es as unknown as { dispatch: Tree }).dispatch);
const enDispatch = flatten((en as unknown as { dispatch: Tree }).dispatch);

// Codigo fuente (sin tests) de toda la app: un key solo esta "en uso" si algun modulo lo referencia.
const sources = import.meta.glob(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
    query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

const KEY_RE = /['"`]dispatch\.([A-Za-z0-9_.]+)['"`]/g;
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const baseKey = (k: string) => k.replace(PLURAL_SUFFIX, '');

const usedKeys = (() => {
    const used = new Set<string>();
    for (const [file, code] of Object.entries(sources)) {
        if (file.includes('/dispatchI18n.')) continue;
        for (const m of code.matchAll(KEY_RE)) used.add(m[1]);
    }
    return used;
})();

const definedBases = new Set(Object.keys(esDispatch).map(baseKey));
const hasKey = (flat: Record<string, string>, key: string) =>
    key in flat || Object.keys(flat).some(k => baseKey(k) === key);

describe('dispatch i18n parity', () => {
    it('es and en define exactly the same keys', () => {
        expect(Object.keys(enDispatch).sort()).toEqual(Object.keys(esDispatch).sort());
    });

    it('every dispatch.* key used by the code exists in es and en', () => {
        const missingEs = [...usedKeys].filter(k => !hasKey(esDispatch, k));
        const missingEn = [...usedKeys].filter(k => !hasKey(enDispatch, k));
        expect({ missingEs, missingEn }).toEqual({ missingEs: [], missingEn: [] });
    });

    it('the code actually uses the new board / panel namespaces (sanity of the scan)', () => {
        const groups = ['board', 'card', 'panel', 'filters', 'actions', 'errors'];
        for (const g of groups) expect([...usedKeys].some(k => k.startsWith(`${g}.`))).toBe(true);
        expect(usedKeys.has('realtime.cancelled')).toBe(true);
        expect(usedKeys.has('panel.notFound')).toBe(true);
    });

    it('English is real text: no "[EN]" placeholders and no empty values in dispatch.*', () => {
        const bad = Object.entries(enDispatch).filter(([, v]) => v.startsWith('[EN]') || v.trim() === '').map(([k]) => k);
        expect(bad).toEqual([]);
    });

    it('English differs from Spanish for the user-facing board labels', () => {
        for (const k of ['board.title', 'actions.startPreparation', 'actions.confirmDelivery', 'panel.notFound']) {
            expect(enDispatch[k]).toBeTruthy();
            expect(enDispatch[k]).not.toBe(esDispatch[k]);
        }
    });

    it('no orphan keys: every dispatch.* key is referenced by some module (no legacy dead keys)', () => {
        const orphans = [...definedBases].filter(k => !usedKeys.has(k));
        expect(orphans).toEqual([]);
    });
});

describe('dispatch English render smoke', () => {
    it('resolves board labels in "en" with interpolation and plurals', async () => {
        const i18n = i18next.createInstance();
        await i18n.init({
            lng: 'en', fallbackLng: false, interpolation: { escapeValue: false },
            resources: { en: { common: en as unknown as Record<string, unknown> } },
            defaultNS: 'common', ns: ['common'],
        });
        const title = i18n.t('dispatch.board.title');
        expect(title).toBe(enDispatch['board.title']);
        expect(title).not.toMatch(/^dispatch\./);
        expect(i18n.t('dispatch.card.boxes', { count: 1 })).not.toMatch(/^dispatch\./);
        expect(i18n.t('dispatch.card.boxes', { count: 5 })).toContain('5');
    });
});
