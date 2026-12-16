import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const load = (lang: string) => JSON.parse(readFileSync(join(root, `public/locales/${lang}/common.json`), 'utf8')).customerProfile as Record<string, unknown>;

const flatten = (obj: Record<string, unknown>, prefix = ''): string[] =>
    Object.entries(obj).flatMap(([k, v]) =>
        typeof v === 'object' && v !== null ? flatten(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]);

const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap(name => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return walk(p);
        return /\.(tsx?)$/.test(name) && !/\.test\./.test(name) ? [p] : [];
    });

/** Quita el sufijo de plural de i18next (`_one`/`_other`) para comparar con la key usada en codigo. */
const baseKey = (k: string) => k.replace(/_(zero|one|two|few|many|other)$/, '');

describe('customerProfile i18n', () => {
    const es = flatten(load('es'));
    const en = flatten(load('en'));

    it('es y en tienen exactamente las mismas keys', () => {
        expect([...en].sort()).toEqual([...es].sort());
    });

    it('no hay placeholders [EN] ni valores vacios', () => {
        for (const lang of ['es', 'en']) {
            const values = JSON.stringify(load(lang));
            expect(values).not.toMatch(/\[EN\]/);
            expect(values).not.toMatch(/:\s*""/);
        }
    });

    it('toda key customerProfile.* usada en el codigo existe en es y en', () => {
        const used = new Set<string>();
        for (const file of walk(join(root, 'src/ui/features/customers'))) {
            const src = readFileSync(file, 'utf8');
            for (const m of src.matchAll(/['"`](customerProfile\.[\w.]+)['"`]/g)) used.add(m[1].replace(/^customerProfile\./, ''));
        }
        const known = new Set(es.map(baseKey));
        const missing = [...used].filter(k => !known.has(k));
        expect(used.size).toBeGreaterThan(30);
        expect(missing).toEqual([]);
    });

    describe('keys customers.* alcanzables desde el perfil (modal de edicion, toasts, Ver perfil)', () => {
        const files = [
            'src/ui/features/customers/components/CustomerFormModal.tsx',
            'src/ui/features/customers/components/CustomerHistoryModal.tsx',
            'src/ui/features/customers/hooks/useCustomerManagement.ts',
        ];
        const full = (lang: string) => JSON.parse(readFileSync(join(root, `public/locales/${lang}/common.json`), 'utf8')).customers as Record<string, unknown>;
        const flat = (o: Record<string, unknown>, p = ''): Record<string, string> =>
            Object.fromEntries(Object.entries(o).flatMap(([k, v]) =>
                typeof v === 'object' && v !== null ? Object.entries(flat(v as Record<string, unknown>, `${p}${k}.`)) : [[`${p}${k}`, String(v)]]));
        const src = files.map(f => readFileSync(join(root, f), 'utf8'));
        const used = [...new Set(src.flatMap(s => [...s.matchAll(/['"`]customers\.([\w.]+)['"`]/g)].map(m => m[1])))];
        const enMap = flat(full('en'));
        const esMap = flat(full('es'));

        it('las keys requeridas por esta pantalla estan en uso', () => {
            for (const k of ['view_profile', 'toast_updated', 'toast_created', 'toast_seller_assigned', 'toast_seller_error', 'input_notes', 'input_notes_placeholder']) {
                expect(used).toContain(k);
            }
        });

        it('todas existen en es y tienen ingles real (sin [EN])', () => {
            const resolved = used.filter(k => k in esMap || Object.keys(esMap).some(x => x.startsWith(`${k}_`)));
            expect(resolved.length).toBeGreaterThan(30);
            for (const k of resolved) {
                const en = enMap[k] ?? enMap[`${k}_other`];
                expect(en, k).toBeTruthy();
                expect(en, k).not.toMatch(/^\[EN\]/);
            }
        });

        it('no queda texto en espanol hardcodeado en esos archivos', () => {
            const joined = src.join('\n');
            expect(joined).not.toContain('>Ver perfil<');
            expect(joined).not.toMatch(/Ver perfil\s*\n/);
            expect(joined).not.toContain('Notas y Observaciones Internas');
            expect(joined).not.toMatch(/showToast\('[^']*[a-z]\.'/);
        });
    });

    it('cubre las keys dinamicas de estado y lista de precios', () => {
        const known = new Set(es.map(baseKey));
        for (const k of ['status.activo', 'status.inactivo', 'price.cliente', 'price.mayoreo', 'price.empleado']) {
            expect(known.has(k)).toBe(true);
        }
    });
});
