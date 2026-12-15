import { describe, it, expect } from 'vitest';
import {
    buildNavSections,
    resolveActiveNav,
    splitForMobile,
    formatBadgeCount,
    flattenNavItems,
    type NavItem,
    type NavSection,
} from './navSections';
import { ROLES } from '../../config/constants';

type P = { resource: string; can_view: boolean };

const ALL_RESOURCES = [
    'pedidos', 'clientes', 'inventario', 'despacho', 'planilla_empleados',
    'usuarios', 'roles', 'auditoria', 'monitoreo', 'reportes', 'config',
];
const perms = (resources: string[]): P[] => resources.map(resource => ({ resource, can_view: true }));
const FULL = perms(ALL_RESOURCES);

const paths = (sections: NavSection[]): string[] =>
    sections.flatMap(s => flattenNavItems(s.items)).flatMap(i => (i.path ? [i.path] : []));
const find = (sections: NavSection[], id: string): NavItem | undefined =>
    sections.flatMap(s => flattenNavItems(s.items)).find(i => i.id === id);

/**
 * Copia fiel del gating del MainLayout ANTES del rediseno (rutas alcanzables desde el menu).
 * Es la "tabla de cobertura": si el nuevo modelo pierde una ruta que esto devuelve, falla.
 */
function legacyReachableRoutes(p: P[], roles: string[], dev: boolean): string[] {
    const canView = (r: string) => p.find(x => x.resource === r)?.can_view;
    const isAdmin = roles.includes(ROLES.ADMIN);
    const out: string[] = ['/inicio'];
    if (canView('pedidos')) out.push('/pedidos');
    if (canView('clientes')) out.push('/clientes');
    if (canView('inventario')) out.push('/inventario');
    if (canView('despacho')) out.push('/despacho');
    if (canView('planilla_empleados')) {
        out.push(
            '/planilla/empleados', '/planilla', '/planilla/historial', '/planilla/horas-extras',
            '/planilla/viaticos', '/planilla/incapacidades', '/planilla/anticipos', '/planilla/descuentos',
            '/planilla/vacaciones', '/planilla/permisos-empleados', '/planilla/bonificaciones',
            '/planilla/otros-ingresos', '/planilla/calculo', '/planilla/exportaciones',
            '/planilla/reportes',
        );
        if (isAdmin || roles.includes(ROLES.PREPARADOR_PLANILLA) || roles.includes(ROLES.APROBADOR_PLANILLA)) {
            out.push('/planilla/configuracion');
        }
        if (isAdmin) out.push('/planilla/go-live');
        out.push('/planilla/permisos', '/planilla/asistente');
    }
    if (canView('usuarios')) out.push('/administrar/usuarios');
    if (canView('roles')) out.push('/administrar/roles');
    if (canView('auditoria')) out.push('/administrar/auditoria');
    if (canView('monitoreo')) out.push('/administrar/monitoreo');
    if (canView('reportes')) out.push('/administrar/reportes');
    if (canView('config')) out.push('/configuracion');
    if (dev) out.push('/design-system');
    return out;
}

describe('buildNavSections', () => {
    it('permisos completos: secciones en orden main, operacion, planilla, administracion', () => {
        const s = buildNavSections(FULL, [ROLES.ADMIN], { dev: true });
        expect(s.map(x => x.id)).toEqual(['main', 'operacion', 'planilla', 'administracion']);
        expect(s[0].titleKey).toBeUndefined();
        expect(s[1].titleKey).toBeDefined();
        expect(s[0].items.map(i => i.path)).toEqual(['/inicio']);
        expect(s[1].items.map(i => i.path)).toEqual(['/pedidos', '/despacho', '/inventario', '/clientes']);
        expect(s[2].items.map(i => i.id)).toEqual(['empleados', 'incidencias', 'historial']);
        expect(s[3].items.map(i => i.id)).toEqual(['usuarios', 'auditoria', 'configuracion']);
    });

    it('Incidencias es toggle-only con 9 hijos (incluye incapacidades)', () => {
        const s = buildNavSections(FULL, [ROLES.ADMIN]);
        const inc = find(s, 'incidencias')!;
        expect(inc.path).toBeUndefined();
        expect(inc.children!.map(c => c.path)).toEqual([
            '/planilla/horas-extras', '/planilla/viaticos', '/planilla/incapacidades',
            '/planilla/anticipos', '/planilla/descuentos', '/planilla/vacaciones',
            '/planilla/permisos-empleados', '/planilla/bonificaciones', '/planilla/otros-ingresos',
        ]);
    });

    it('Historial y reportes: path propio + 6 hijos; /planilla usa end', () => {
        const s = buildNavSections(FULL, [ROLES.ADMIN]);
        const h = find(s, 'historial')!;
        expect(h.path).toBe('/planilla/historial');
        expect(h.children!.map(c => c.path)).toEqual([
            '/planilla', '/planilla/calculo', '/planilla/exportaciones',
            '/planilla/reportes', '/administrar/reportes', '/planilla/asistente',
        ]);
        expect(h.children![0].end).toBe(true);
    });

    it('Usuarios y roles y Configuracion: hijos segun spec (design-system solo DEV)', () => {
        const s = buildNavSections(FULL, [ROLES.ADMIN], { dev: true });
        expect(find(s, 'usuarios')!.path).toBe('/administrar/usuarios');
        expect(find(s, 'usuarios')!.children!.map(c => c.path)).toEqual([
            '/equipo', '/administrar/roles', '/planilla/permisos',
        ]);
        expect(find(s, 'configuracion')!.path).toBe('/configuracion');
        expect(find(s, 'configuracion')!.children!.map(c => c.path)).toEqual([
            '/planilla/configuracion', '/planilla/go-live', '/administrar/monitoreo', '/design-system',
        ]);
    });

    it('badges: Pedidos -> pendingOrders, Despacho -> toDispatch; mobilePrimary en Inicio y operacion', () => {
        const s = buildNavSections(FULL, [ROLES.ADMIN]);
        expect(find(s, 'pedidos')!.badge).toBe('pendingOrders');
        expect(find(s, 'despacho')!.badge).toBe('toDispatch');
        expect(find(s, 'inicio')!.mobilePrimary).toBe(true);
        for (const id of ['pedidos', 'despacho', 'productos', 'clientes']) {
            expect(find(s, id)!.mobilePrimary).toBe(true);
        }
        expect(find(s, 'empleados')!.mobilePrimary).toBeFalsy();
    });

    it('oculta item sin permiso (/despacho)', () => {
        const s = buildNavSections(perms(ALL_RESOURCES.filter(r => r !== 'despacho')), [ROLES.ADMIN]);
        expect(paths(s)).not.toContain('/despacho');
        expect(paths(s)).toContain('/pedidos');
    });

    it('padre visible si algun hijo visible; pierde path si su propio gate falla', () => {
        const s = buildNavSections(perms(['monitoreo']), []);
        const cfg = find(s, 'configuracion')!;
        expect(cfg).toBeDefined();
        expect(cfg.path).toBeUndefined();
        expect(cfg.children!.map(c => c.path)).toEqual(['/administrar/monitoreo']);
    });

    it('padre oculto si ningun hijo visible (Incidencias sin planilla_empleados)', () => {
        const s = buildNavSections(perms(['pedidos']), [ROLES.ADMIN]);
        expect(find(s, 'incidencias')).toBeUndefined();
    });

    it('seccion vacia se omite (sin planilla ni admin)', () => {
        const s = buildNavSections(perms(['pedidos']), []);
        expect(s.map(x => x.id)).toEqual(['main', 'operacion']);
    });

    it('sin permisos: solo Inicio', () => {
        const s = buildNavSections([], []);
        expect(s.map(x => x.id)).toEqual(['main']);
        expect(paths(s)).toEqual(['/inicio']);
    });

    it('can_view=false equivale a sin permiso', () => {
        const s = buildNavSections([{ resource: 'pedidos', can_view: false }], []);
        expect(paths(s)).not.toContain('/pedidos');
    });

    it('/equipo solo con canView(usuarios); /design-system solo con dev', () => {
        expect(paths(buildNavSections(perms(['usuarios']), []))).toContain('/equipo');
        expect(paths(buildNavSections(perms(['roles', 'config']), []))).not.toContain('/equipo');
        expect(paths(buildNavSections(FULL, [ROLES.ADMIN]))).not.toContain('/design-system');
        expect(paths(buildNavSections(FULL, [ROLES.ADMIN], { dev: false }))).not.toContain('/design-system');
        expect(paths(buildNavSections(FULL, [ROLES.ADMIN], { dev: true }))).toContain('/design-system');
    });

    it('config planilla: admin/preparador/aprobador; go-live: solo admin (ambos requieren planilla_empleados)', () => {
        const pl = perms(['planilla_empleados']);
        expect(paths(buildNavSections(pl, [ROLES.PREPARADOR_PLANILLA]))).toContain('/planilla/configuracion');
        expect(paths(buildNavSections(pl, [ROLES.APROBADOR_PLANILLA]))).toContain('/planilla/configuracion');
        expect(paths(buildNavSections(pl, [ROLES.SUPERVISOR]))).not.toContain('/planilla/configuracion');
        expect(paths(buildNavSections(pl, [ROLES.PREPARADOR_PLANILLA]))).not.toContain('/planilla/go-live');
        expect(paths(buildNavSections(pl, [ROLES.ADMIN]))).toContain('/planilla/go-live');
        expect(paths(buildNavSections(perms(['pedidos']), [ROLES.ADMIN]))).not.toContain('/planilla/go-live');
    });

    it('es pura: misma entrada -> mismo resultado, entradas sin mutar', () => {
        const p = perms(ALL_RESOURCES);
        const r = [ROLES.ADMIN];
        const pSnap = JSON.stringify(p);
        const rSnap = JSON.stringify(r);
        const a = buildNavSections(p, r, { dev: true });
        const b = buildNavSections(p, r, { dev: true });
        expect(a).toEqual(b);
        expect(JSON.stringify(p)).toBe(pSnap);
        expect(JSON.stringify(r)).toBe(rSnap);
    });

    describe('cobertura: ninguna ruta del menu previo se pierde', () => {
        const roleSets: string[][] = [
            [], [ROLES.ADMIN], [ROLES.PREPARADOR_PLANILLA], [ROLES.APROBADOR_PLANILLA], [ROLES.SUPERVISOR],
            [ROLES.PREPARADOR_PLANILLA, ROLES.APROBADOR_PLANILLA],
        ];
        const permSets: Array<[string, P[]]> = [
            ['todos', FULL],
            ['ninguno', []],
            ...ALL_RESOURCES.map((r): [string, P[]] => [`solo ${r}`, perms([r])]),
            ['todos menos usuarios', perms(ALL_RESOURCES.filter(r => r !== 'usuarios'))],
        ];
        for (const [label, p] of permSets) {
            for (const roles of roleSets) {
                for (const dev of [false, true]) {
                    it(`${label} | roles=[${roles.join(',')}] | dev=${dev}`, () => {
                        const reachable = paths(buildNavSections(p, roles, { dev }));
                        for (const route of legacyReachableRoutes(p, roles, dev)) {
                            expect(reachable, `falta ${route}`).toContain(route);
                        }
                    });
                }
            }
        }

        it('no aparecen rutas nuevas fuera de /equipo respecto al menu previo (mismo gating)', () => {
            for (const [, p] of permSets) {
                for (const roles of roleSets) {
                    const legacy = new Set(legacyReachableRoutes(p, roles, true));
                    const extra = paths(buildNavSections(p, roles, { dev: true })).filter(x => !legacy.has(x));
                    expect(extra.every(x => x === '/equipo')).toBe(true);
                }
            }
        });
    });
});

describe('resolveActiveNav', () => {
    const s = buildNavSections(FULL, [ROLES.ADMIN], { dev: true });

    it('/planilla/vacaciones -> trail Incidencias > Vacaciones', () => {
        const trail = resolveActiveNav(s, '/planilla/vacaciones');
        expect(trail[0]).toBe('incidencias');
        expect(trail).toHaveLength(2);
        expect(trail[1]).toBe(find(s, 'incidencias')!.children!.find(c => c.path === '/planilla/vacaciones')!.id);
    });

    it('end: /planilla/historial NO enciende /planilla (Quincenas)', () => {
        const quincenasId = find(s, 'historial')!.children!.find(c => c.path === '/planilla')!.id;
        const trail = resolveActiveNav(s, '/planilla/historial');
        expect(trail).toEqual(['historial']);
        expect(trail).not.toContain(quincenasId);
    });

    it('/planilla exacto -> Historial > Quincenas', () => {
        const trail = resolveActiveNav(s, '/planilla');
        expect(trail[0]).toBe('historial');
        expect(trail).toHaveLength(2);
    });

    it('longest-match: /planilla/historial/abc -> historial; /administrar/roles/Admin -> usuarios > roles', () => {
        expect(resolveActiveNav(s, '/planilla/historial/abc')).toEqual(['historial']);
        const t = resolveActiveNav(s, '/administrar/roles/Admin');
        expect(t[0]).toBe('usuarios');
        expect(t).toHaveLength(2);
    });

    it('sin coincidencia -> []; no confunde prefijos parciales', () => {
        expect(resolveActiveNav(s, '/nada')).toEqual([]);
        expect(resolveActiveNav(s, '/pedidosx')).toEqual([]);
    });

    it('/inicio -> [inicio]', () => {
        expect(resolveActiveNav(s, '/inicio')).toEqual(['inicio']);
    });
});

describe('splitForMobile', () => {
    it('primary = Inicio + operacion mobilePrimary; drawer = resto', () => {
        const s = buildNavSections(FULL, [ROLES.ADMIN]);
        const { primary, drawer } = splitForMobile(s);
        expect(primary.map(i => i.path)).toEqual(['/inicio', '/pedidos', '/despacho', '/inventario', '/clientes']);
        expect(drawer.map(d => d.id)).toEqual(['planilla', 'administracion']);
    });

    it('paridad de gating: sin permiso no aparece ni en primary ni en drawer', () => {
        const s = buildNavSections(perms(['pedidos', 'usuarios']), []);
        const { primary, drawer } = splitForMobile(s);
        expect(primary.map(i => i.path)).toEqual(['/inicio', '/pedidos']);
        expect(drawer.map(d => d.id)).toEqual(['administracion']);
        const all = [...primary, ...drawer.flatMap(d => d.items)].flatMap(i => flattenNavItems([i])).map(i => i.path);
        expect(all).not.toContain('/despacho');
    });

    it('items no primarios de operacion pasan al drawer (sin perder rutas)', () => {
        const custom: NavSection[] = [
            { id: 'operacion', titleKey: 't', items: [
                { id: 'a', labelKey: 'a', icon: 'home', path: '/a', mobilePrimary: true },
                { id: 'b', labelKey: 'b', icon: 'home', path: '/b' },
            ] },
        ];
        const { primary, drawer } = splitForMobile(custom);
        expect(primary.map(i => i.id)).toEqual(['a']);
        expect(drawer).toHaveLength(1);
        expect(drawer[0].items.map(i => i.id)).toEqual(['b']);
    });

    it('sin permisos: drawer vacio', () => {
        expect(splitForMobile(buildNavSections([], [])).drawer).toEqual([]);
    });
});

describe('formatBadgeCount', () => {
    it('0/undefined/negativo -> null', () => {
        expect(formatBadgeCount(0)).toBeNull();
        expect(formatBadgeCount(undefined)).toBeNull();
        expect(formatBadgeCount(-3)).toBeNull();
    });
    it('1..99 literal, >99 -> 99+', () => {
        expect(formatBadgeCount(5)).toBe('5');
        expect(formatBadgeCount(99)).toBe('99');
        expect(formatBadgeCount(100)).toBe('99+');
        expect(formatBadgeCount(1234)).toBe('99+');
    });
});
