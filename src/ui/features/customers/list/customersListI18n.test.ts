import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const loadList = (lang: string) =>
    (JSON.parse(readFileSync(join(root, `public/locales/${lang}/common.json`), 'utf8')).customers?.list ?? {}) as Record<string, unknown>;

const flatten = (obj: Record<string, unknown>, prefix = ''): Record<string, string> =>
    Object.fromEntries(Object.entries(obj).flatMap(([k, v]) =>
        typeof v === 'object' && v !== null
            ? Object.entries(flatten(v as Record<string, unknown>, `${prefix}${k}.`))
            : [[`${prefix}${k}`, String(v)]]));

const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return walk(p);
        return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [p] : [];
    });

/** Quita el sufijo de plural de i18next para comparar con la key usada en codigo. */
const baseKey = (k: string) => k.replace(/_(zero|one|two|few|many|other)$/, '');

describe('customers.list i18n (ACL-12)', () => {
    const es = flatten(loadList('es'));
    const en = flatten(loadList('en'));

    it('el bloque existe en es y en', () => {
        expect(Object.keys(es).length).toBeGreaterThan(40);
        expect(Object.keys(en).length).toBeGreaterThan(40);
    });

    it('es y en tienen exactamente las mismas keys', () => {
        expect(Object.keys(en).sort()).toEqual(Object.keys(es).sort());
    });

    it('ingles real: sin placeholders [EN], sin valores vacios y distinto del espanol en las frases largas', () => {
        for (const map of [es, en]) {
            for (const [k, v] of Object.entries(map)) {
                expect(v, k).toBeTruthy();
                expect(v, k).not.toMatch(/\[EN\]/);
            }
        }
        for (const k of ['banner.all', 'banner.description', 'bulk.description_other','empty.filtered']) {
            expect(en[k], k).not.toBe(es[k]);
        }
    });

    it('toda key customers.list.* usada en el codigo existe en es y en', () => {
        const used = new Set<string>();
        const files = [...walk(join(root, 'src/ui/features/customers/list')), join(root, 'src/ui/features/customers/CustomerListView.tsx')];
        for (const file of files) {
            const src = readFileSync(file, 'utf8');
            for (const m of src.matchAll(/['"`]customers\.list\.([\w.]+)['"`]/g)) used.add(m[1]);
        }
        const known = new Set(Object.keys(es).map(baseKey));
        const missing = [...used].filter((k) => !known.has(k));
        expect(used.size).toBeGreaterThan(30);
        expect(missing).toEqual([]);
    });

    it('cubre las keys dinamicas (chips, precios, menu)', () => {
        const known = new Set(Object.keys(es).map(baseKey));
        for (const k of [
            'chips.all', 'chips.mayoreo', 'chips.cliente', 'chips.empleado', 'chips.inactivos',
            'price.mayoreo', 'price.cliente', 'price.empleado',
            'menu.order', 'menu.assign', 'menu.history', 'menu.edit', 'menu.link', 'menu.unlink', 'menu.deactivate', 'menu.reactivate',
        ]) {
            expect(known.has(k), k).toBe(true);
        }
    });

    it('copy alineado al spec/PDF (valores, no solo keys)', () => {
        expect(es['eyebrow']).toBe('Operación');
        expect(en['eyebrow']).toBe('Operations');
        expect(es['row.noSeller']).toBe('Sin asignar');
        expect(en['row.noSeller']).toBe('Unassigned');
        expect(es['row.employeeNote']).toBe('Compras se descuentan en planilla');
        expect(en['row.employeeNote']).toBe('Purchases are deducted from payroll');
    });

    it('el resumen en masa conserva los marcadores de interpolacion en ambos idiomas', () => {
        for (const map of [es, en]) {
            expect(map['bulk.summary']).toContain('{{ok}}');
            expect(map['bulk.summary']).toContain('{{failed}}');
            expect(map['bulk.summaryOneFailed']).toContain('{{ok}}');
            expect(map['banner.some_one']).toContain('{{count}}');
            expect(map['banner.some_other']).toContain('{{count}}');
        }
    });
});
