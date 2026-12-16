/**
 * Contrato i18n del Inicio: toda clave `home.*` usada en el codigo existe en es y en (ingles real), ambos idiomas
 * tienen el mismo conjunto de claves y las mismas interpolaciones, y no hay marcadores "[EN]".
 */
import { describe, it, expect } from 'vitest';
import es from '../../../../../public/locales/es/common.json';
import en from '../../../../../public/locales/en/common.json';

type Tree = { [k: string]: string | Tree };

const flatten = (node: Tree, prefix = ''): Record<string, string> =>
    Object.entries(node).reduce<Record<string, string>>((acc, [k, v]) => {
        const key = prefix ? `${prefix}.${k}` : k;
        return typeof v === 'string' ? { ...acc, [key]: v } : { ...acc, ...flatten(v, key) };
    }, {});

const esHome = flatten((es as unknown as { home: Tree }).home, 'home');
const enHome = flatten((en as unknown as { home: Tree }).home, 'home');

// Codigo fuente del Inicio (sin tests): el contenedor y todo `home/`.
const sources = import.meta.glob(['../DashboardView.tsx', './*.ts', './*.tsx', '!./*.test.ts', '!./*.test.tsx'], {
    query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

const PERIODS = ['7', '30', '90'];
const GREETINGS = ['morning', 'afternoon', 'night'];

/** Claves `home.*` literales del codigo + las plantillas conocidas expandidas. */
const usedKeys = (): string[] => {
    const keys = new Set<string>();
    for (const src of Object.values(sources)) {
        for (const m of src.matchAll(/['"`](home\.[A-Za-z0-9_.]*(?:\$\{[^}]+\}[A-Za-z0-9_.]*)*)['"`]/g)) {
            const raw = m[1];
            if (!raw.includes('${')) { keys.add(raw); continue; }
            const options = raw.includes('.period.') ? PERIODS : raw.includes('.greeting.') ? GREETINGS : null;
            if (!options) throw new Error(`Plantilla i18n sin expansion conocida: ${raw}`);
            options.forEach(o => keys.add(raw.replace(/\$\{[^}]+\}/, o)));
        }
    }
    return [...keys];
};

const PLURAL = /_(zero|one|two|few|many|other)$/;
const baseKey = (k: string): string => k.replace(PLURAL, '');
const vars = (s: string): string[] => [...s.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map(m => m[1]).sort();

describe('home i18n', () => {
    it('el escaneo del codigo encuentra las claves esperadas (guarda contra regex rota)', () => {
        const keys = usedKeys();
        expect(keys.length).toBeGreaterThan(30);
        expect(keys).toEqual(expect.arrayContaining([
            'home.error.retry', 'home.sellFirst.title', 'home.recent.viewAll', 'home.empty.title', 'home.sales.period.30.tab', 'home.autoRefresh',
        ]));
    });

    it.each([['es', esHome], ['en', enHome]] as const)('%s: toda clave usada existe (con o sin plural)', (_lang, dict) => {
        const defined = new Set(Object.keys(dict).map(baseKey));
        const missing = usedKeys().filter(k => !defined.has(k));
        expect(missing).toEqual([]);
    });

    it('es y en tienen exactamente el mismo conjunto de claves bajo home', () => {
        expect(Object.keys(enHome).sort()).toEqual(Object.keys(esHome).sort());
    });

    it('cada clave usa las mismas interpolaciones en es y en', () => {
        const mismatched = Object.keys(esHome).filter(k => vars(esHome[k]).join() !== vars(enHome[k] ?? '').join());
        expect(mismatched).toEqual([]);
    });

    it('en: sin marcadores [EN] ni vacios y es ingles real (no copia del espanol)', () => {
        const values = Object.entries(enHome);
        expect(values.filter(([, v]) => /\[EN\]/i.test(v) || v.trim() === '')).toEqual([]);
        // Mismo texto en ambos idiomas solo es valido para valores sin palabras (p. ej. "{{pct}}").
        const copied = values.filter(([k, v]) => v === esHome[k] && /[A-Za-zÁÉÍÓÚáéíóúñ]{3,}/.test(v.replace(/\{\{[^}]+\}\}/g, '')));
        expect(copied).toEqual([]);
        expect(values.filter(([, v]) => /[áéíóúñ¿¡]/i.test(v))).toEqual([]);
    });

    it('R6b: home.sellers.* existe en es y en (ingles real) con plural de pedidos y subtitulo "Mismo criterio que Ventas"', () => {
        const names = ['title', 'subtitle', 'orders_one', 'orders_other', 'empty', 'aria'];
        for (const n of names) {
            expect(esHome[`home.sellers.${n}`], `es ${n}`).toBeTruthy();
            expect(enHome[`home.sellers.${n}`], `en ${n}`).toBeTruthy();
        }
        expect(esHome['home.sellers.subtitle']).toBe('Mismo criterio que Ventas');
        expect(enHome['home.sellers.orders_one']).toBe('{{count}} order');
        expect(enHome['home.sellers.orders_other']).toBe('{{count}} orders');
        expect(usedKeys()).toContain('home.sellers.title');
    });

    it('formato de hora: es "a la"/"a las" por plural; en "Updated at"', () => {
        expect(esHome['home.updated_one']).toMatch(/^Actualizado a la \{\{time\}\}$/);
        expect(esHome['home.updated_other']).toMatch(/^Actualizado a las \{\{time\}\}$/);
        expect(enHome['home.updated_one']).toBe('Updated at {{time}}');
        expect(esHome['home.autoRefresh']).toBe('se actualiza solo');
        expect(enHome['home.autoRefresh']).toBe('auto-refreshes');
    });
});
