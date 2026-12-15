import { describe, it, expect } from 'vitest';
import es from '../../../public/locales/es/common.json';
import en from '../../../public/locales/en/common.json';
import { buildNavSections, flattenNavItems } from './navSections';
import { ROLES } from '../../config/constants';

const FULL_PERMS = [
    'pedidos', 'despacho', 'inventario', 'clientes', 'planilla_empleados', 'usuarios',
    'roles', 'auditoria', 'monitoreo', 'reportes', 'config',
].map(resource => ({ resource, can_view: true }));

const STATIC_KEYS = [
    'shell.breadcrumbRoot', 'shell.more', 'shell.drawerTitle',
    'shell.openMenu', 'shell.closeMenu', 'shell.navLabel',
];

/** Mismo valor en es y en es legitimo (marca / etiqueta de desarrollo). */
const SAME_IN_BOTH = new Set(['shell.breadcrumbRoot', 'shell.nav.design-system']);

const lookup = (dict: unknown, key: string): unknown =>
    key.split('.').reduce<unknown>((acc, part) => (acc as Record<string, unknown> | undefined)?.[part], dict);

const emitted = (): string[] => {
    const sections = buildNavSections(FULL_PERMS, [ROLES.ADMIN], { dev: true });
    const keys = new Set<string>(STATIC_KEYS);
    for (const s of sections) {
        if (s.titleKey) keys.add(s.titleKey);
        for (const i of flattenNavItems(s.items)) keys.add(i.labelKey);
    }
    return [...keys];
};

describe('shell i18n', () => {
    it('el modelo emite claves (sanity: secciones + items + estaticas)', () => {
        expect(emitted().length).toBeGreaterThan(35);
        expect(emitted()).toContain('shell.sections.planilla');
        expect(emitted()).toContain('shell.nav.vacaciones');
    });

    it.each(emitted())('%s resuelve en es y en en (texto real, no la clave)', (key) => {
        const esValue = lookup(es, key);
        const enValue = lookup(en, key);
        expect(typeof esValue).toBe('string');
        expect(typeof enValue).toBe('string');
        expect((esValue as string).length).toBeGreaterThan(0);
        expect((enValue as string).length).toBeGreaterThan(0);
        expect(esValue).not.toBe(key);
        expect(enValue).not.toBe(key);
        if (!SAME_IN_BOTH.has(key)) expect(enValue).not.toBe(esValue);
    });
});
