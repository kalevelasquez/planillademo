import { describe, it, expect } from 'vitest';
import es from '../../../../../public/locales/es/common.json';
import en from '../../../../../public/locales/en/common.json';

/**
 * i18n de Productos (R4a): todo `inventory.list.*` que usa el codigo existe en es Y en en, ambos idiomas tienen
 * las mismas llaves e interpolaciones, y el ingles es real (nada de "[EN]"). Es la red de seguridad de los textos
 * que ya no estan hard-codeados en la vista.
 */

type Json = { [k: string]: Json | string };
const listOf = (root: unknown): Json => ((root as { inventory: { list: Json } }).inventory.list);
const esList = listOf(es);
const enList = listOf(en);

/** Hojas aplanadas: 'row.boxes_one' -> texto. */
const leaves = (obj: Json, path: string[] = []): Record<string, string> =>
    Object.entries(obj).reduce<Record<string, string>>((acc, [k, v]) => {
        if (typeof v === 'string') acc[[...path, k].join('.')] = v;
        else Object.assign(acc, leaves(v, [...path, k]));
        return acc;
    }, {});

const esLeaves = leaves(esList);
const enLeaves = leaves(enList);

const placeholdersOf = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]).sort();

/** Llaves estaticas `inventory.list.*` que aparecen literales en el codigo de la feature (sin tests). */
const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const usedKeys = [...new Set(
    Object.values(sources).flatMap(src => [...src.matchAll(/['"`](inventory\.list\.[\w.-]+)['"`]/g)].map(m => m[1].replace(/^inventory\.list\./, ''))),
)].sort();

/** Una llave "existe" si es hoja, tiene variantes de plural (`_one`/`_other`) o es un prefijo de grupo (`modals.stock` + `.title`). */
const exists = (flat: Record<string, string>, key: string) =>
    key in flat || `${key}_other` in flat || Object.keys(flat).some(k => k.startsWith(`${key}.`));

describe('inventory.list i18n (R4a)', () => {
    it('the scan actually finds the keys used by the feature', () => {
        expect(Object.keys(sources).length).toBeGreaterThan(10);
        expect(usedKeys.length).toBeGreaterThan(40);
    });

    it.each(usedKeys)('"%s" exists in es and en', key => {
        expect(exists(esLeaves, key), `es missing ${key}`).toBe(true);
        expect(exists(enLeaves, key), `en missing ${key}`).toBe(true);
    });

    it('dynamic keys are covered: sort.<orden>, confirm.<baja|reactivar>.{title,message,confirm}, modals.<stock|price>.{title,label}', () => {
        const dynamic = [
            ...['menos-stock', 'mas-dias', 'reciente'].map(s => `sort.${s}`),
            ...['baja', 'reactivar'].flatMap(k => ['title', 'message', 'confirm'].map(f => `confirm.${k}.${f}`)),
            ...['stock', 'price'].flatMap(m => ['title', 'label'].map(f => `modals.${m}.${f}`)),
        ];
        for (const key of dynamic) {
            expect(esLeaves[key], `es ${key}`).toBeTruthy();
            expect(enLeaves[key], `en ${key}`).toBeTruthy();
        }
    });

    it('es and en define exactly the same keys', () => {
        expect(Object.keys(enLeaves).sort()).toEqual(Object.keys(esLeaves).sort());
    });

    it('both languages keep the same {{interpolations}} per key', () => {
        for (const key of Object.keys(esLeaves)) {
            expect(placeholdersOf(enLeaves[key]), key).toEqual(placeholdersOf(esLeaves[key]));
        }
    });

    it('unit plurals exist in both languages (boxes_one / boxes_other)', () => {
        for (const flat of [esLeaves, enLeaves]) {
            expect(flat['row.boxes_one']).toContain('{{count}}');
            expect(flat['row.boxes_other']).toContain('{{count}}');
        }
        expect(enLeaves['row.boxes_one']).toBe('{{count}} box');
        expect(enLeaves['row.boxes_other']).toBe('{{count}} boxes');
    });

    it('English is real: no "[EN]" placeholders and no empty strings', () => {
        for (const [key, value] of Object.entries(enLeaves)) {
            expect(value.trim(), key).not.toBe('');
            expect(value.startsWith('[EN]'), key).toBe(false);
        }
    });

    it('English is translated, not copied from Spanish (only language-neutral words may match)', () => {
        const identical = Object.keys(esLeaves).filter(k => esLeaves[k] === enLeaves[k]).sort();
        expect(identical).toEqual(['importHistory.tableLabel', 'row.daysValue', 'table.stock']);
    });

    it('the new modal / confirm texts are in place (es + en)', () => {
        expect(esLeaves['menu.adjustStock']).toBe('Ajustar stock');
        expect(enLeaves['menu.adjustStock']).toBe('Adjust stock');
        expect(esLeaves['menu.changePrice']).toBe('Cambiar precio');
        expect(enLeaves['menu.changePrice']).toBe('Change price');
        expect(esLeaves['menu.changePhoto']).toBe('Cambiar foto');
        expect(enLeaves['menu.changePhoto']).toBe('Change photo');
        expect(esLeaves['confirm.baja.confirm']).toBe('Dar de baja');
        expect(enLeaves['confirm.baja.confirm']).toBe('Discontinue');
    });
});
