import { describe, it, expect } from 'vitest';
import es from '../../../../../public/locales/es/common.json';
import en from '../../../../../public/locales/en/common.json';
import { getOrderRowActions } from './orderRowActions';

const lookup = (dict: unknown, key: string): unknown =>
    key.split('.').reduce<unknown>((acc, part) => (acc as Record<string, unknown> | undefined)?.[part], dict);

const flatten = (obj: unknown, prefix = ''): string[] =>
    Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
        v && typeof v === 'object' ? flatten(v, `${prefix}${k}.`) : [`${prefix}${k}`]
    );

const ALL = { canApprove: true, canCancel: true, canDispatch: true, canDispatchEdit: true };
const STATUSES = ['Draft', 'Pending', 'Approved', 'In Preparation', 'Delivered', 'Cancelled'];

/** Misma palabra en ambos idiomas es legitima (marca / termino). */
const SAME_IN_BOTH = new Set([
    'orders.list.channel.whatsapp', 'orders.list.channel.web', 'orders.list.columns.total',
    'orders.list.waiting.min', 'orders.list.waiting.h',
]);

describe('status.pending / "Por aprobar"', () => {
    it('es: "Por aprobar"; en: "To approve" (ingles real)', () => {
        expect(lookup(es, 'status.pending')).toBe('Por aprobar');
        expect(lookup(en, 'status.pending')).toBe('To approve');
    });
});

describe('orders.list i18n', () => {
    const esKeys = flatten(lookup(es, 'orders.list')).sort();
    const enKeys = flatten(lookup(en, 'orders.list')).sort();

    it('existe el bloque y tiene claves suficientes', () => {
        expect(esKeys.length).toBeGreaterThan(40);
    });

    it('es y en tienen exactamente las mismas claves (paridad)', () => {
        expect(enKeys).toEqual(esKeys);
    });

    it.each(esKeys)('%s: texto real en es y en en (en distinto de es)', (key) => {
        const full = `orders.list.${key}`;
        const e = lookup(es, full);
        const n = lookup(en, full);
        expect(typeof e).toBe('string');
        expect(typeof n).toBe('string');
        expect((n as string).length).toBeGreaterThan(0);
        expect(n).not.toMatch(/^\[EN\]/);
        if (!SAME_IN_BOTH.has(full) && /[a-zA-Z]{4,}/.test(e as string)) expect(n).not.toBe(e);
    });

    it('toda labelKey / disabledReasonKey emitida por getOrderRowActions resuelve en es y en', () => {
        const keys = new Set<string>();
        for (const status of STATUSES) {
            for (const origin of ['web', 'interno']) {
                for (const a of getOrderRowActions({ status, origin }, ALL)) {
                    keys.add(a.labelKey);
                    if (a.disabledReasonKey) keys.add(a.disabledReasonKey);
                }
            }
        }
        expect(keys.size).toBeGreaterThanOrEqual(12);
        for (const key of keys) {
            expect(typeof lookup(es, key), `es ${key}`).toBe('string');
            expect(typeof lookup(en, key), `en ${key}`).toBe('string');
        }
    });
});
