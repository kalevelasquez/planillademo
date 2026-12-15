import { ROLES } from '../../config/constants';
import type { Permission } from '../../services/permissionService';

/** Claves de icono; el mapeo a componentes lucide vive en navIcons.ts (el builder no usa JSX). */
export type NavIconKey =
    | 'home' | 'cart' | 'truck' | 'package' | 'users' | 'user-check' | 'shield' | 'history'
    | 'settings' | 'bar-chart' | 'activity' | 'palette' | 'calendar-clock' | 'clock' | 'wallet'
    | 'wallet-2' | 'heart-pulse' | 'hand-coins' | 'landmark' | 'calendar-range' | 'calendar-off'
    | 'gift' | 'calculator' | 'file-spreadsheet' | 'clipboard-list' | 'clipboard-check'
    | 'shield-check' | 'bot' | 'layers' | 'folder-clock';

export type NavBadgeKey = 'pendingOrders' | 'toDispatch';

export interface NavItem {
    id: string;
    labelKey: string;
    icon: NavIconKey;
    /** Sin path = el item solo expande/colapsa (toggle-only). */
    path?: string;
    /** Coincidencia exacta (no prefijo), p. ej. `/planilla`. */
    end?: boolean;
    badge?: NavBadgeKey;
    mobilePrimary?: boolean;
    children?: NavItem[];
}

export type NavSectionId = 'main' | 'operacion' | 'planilla' | 'administracion';

export interface NavSection {
    id: NavSectionId;
    titleKey?: string;
    items: NavItem[];
}

type PermLike = Pick<Permission, 'resource' | 'can_view'>;

const nav = (id: string) => `shell.nav.${id}`;

/** Un item cuyo `gate` falla se omite; un padre sobrevive si algun hijo es visible (sin path si su gate falla). */
interface Spec extends Omit<NavItem, 'labelKey' | 'children'> {
    gate: boolean;
    children?: Spec[];
}

function resolve(spec: Spec): NavItem | null {
    const { gate, children, ...rest } = spec;
    const item: NavItem = { ...rest, labelKey: nav(spec.id) };
    if (children) {
        const visible = children.map(resolve).filter((c): c is NavItem => c !== null);
        if (visible.length === 0 && !gate) return null;
        if (visible.length === 0) return item; // hoja con gate propio
        item.children = visible;
        if (!gate) delete item.path;
        return item;
    }
    return gate ? item : null;
}

/**
 * Modelo de navegacion del panel (puro). Replica el gating del menu previo:
 * `canView(resource)` por item y checks de rol de planilla.
 */
export function buildNavSections(
    perms: readonly PermLike[],
    roles: readonly string[],
    opts: { dev?: boolean } = {},
): NavSection[] {
    const canView = (resource: string) => !!perms.find(p => p.resource === resource)?.can_view;
    const isAdmin = roles.includes(ROLES.ADMIN);
    const planilla = canView('planilla_empleados');
    const planillaConfigRole =
        isAdmin || roles.includes(ROLES.PREPARADOR_PLANILLA) || roles.includes(ROLES.APROBADOR_PLANILLA);

    const leaf = (id: string, icon: NavIconKey, path: string, gate: boolean, extra: Partial<Spec> = {}): Spec =>
        ({ id, icon, path, gate, ...extra });

    const specs: Array<{ id: NavSectionId; items: Spec[] }> = [
        {
            id: 'main',
            items: [leaf('inicio', 'home', '/inicio', true, { mobilePrimary: true })],
        },
        {
            id: 'operacion',
            items: [
                leaf('pedidos', 'cart', '/pedidos', canView('pedidos'), { badge: 'pendingOrders', mobilePrimary: true }),
                leaf('despacho', 'truck', '/despacho', canView('despacho'), { badge: 'toDispatch', mobilePrimary: true }),
                leaf('productos', 'package', '/inventario', canView('inventario'), { mobilePrimary: true }),
                leaf('clientes', 'users', '/clientes', canView('clientes'), { mobilePrimary: true }),
            ],
        },
        {
            id: 'planilla',
            items: [
                leaf('empleados', 'users', '/planilla/empleados', planilla),
                {
                    id: 'incidencias', icon: 'layers', gate: false,
                    children: [
                        leaf('horas-extras', 'clock', '/planilla/horas-extras', planilla),
                        leaf('viaticos', 'wallet', '/planilla/viaticos', planilla),
                        leaf('incapacidades', 'heart-pulse', '/planilla/incapacidades', planilla),
                        leaf('anticipos', 'hand-coins', '/planilla/anticipos', planilla),
                        leaf('descuentos', 'landmark', '/planilla/descuentos', planilla),
                        leaf('vacaciones', 'calendar-range', '/planilla/vacaciones', planilla),
                        leaf('permisos-empleados', 'calendar-off', '/planilla/permisos-empleados', planilla),
                        leaf('bonificaciones', 'gift', '/planilla/bonificaciones', planilla),
                        leaf('otros-ingresos', 'wallet-2', '/planilla/otros-ingresos', planilla),
                    ],
                },
                {
                    id: 'historial', icon: 'folder-clock', path: '/planilla/historial', gate: planilla,
                    children: [
                        leaf('quincenas', 'calendar-clock', '/planilla', planilla, { end: true }),
                        leaf('calculo', 'calculator', '/planilla/calculo', planilla),
                        leaf('exportaciones', 'file-spreadsheet', '/planilla/exportaciones', planilla),
                        leaf('reportes-planilla', 'clipboard-list', '/planilla/reportes', planilla),
                        leaf('reportes-bi', 'bar-chart', '/administrar/reportes', canView('reportes')),
                        leaf('asistente', 'bot', '/planilla/asistente', planilla),
                    ],
                },
            ],
        },
        {
            id: 'administracion',
            items: [
                {
                    id: 'usuarios', icon: 'user-check', path: '/administrar/usuarios', gate: canView('usuarios'),
                    children: [
                        leaf('equipo', 'users', '/equipo', canView('usuarios')),
                        leaf('roles', 'shield', '/administrar/roles', canView('roles')),
                        leaf('permisos', 'shield-check', '/planilla/permisos', planilla),
                    ],
                },
                leaf('auditoria', 'history', '/administrar/auditoria', canView('auditoria')),
                {
                    id: 'configuracion', icon: 'settings', path: '/configuracion', gate: canView('config'),
                    children: [
                        leaf('config-planilla', 'settings', '/planilla/configuracion', planilla && planillaConfigRole),
                        leaf('go-live', 'clipboard-check', '/planilla/go-live', planilla && isAdmin),
                        leaf('monitoreo', 'activity', '/administrar/monitoreo', canView('monitoreo')),
                        leaf('design-system', 'palette', '/design-system', !!opts.dev),
                    ],
                },
            ],
        },
    ];

    return specs
        .map(({ id, items }): NavSection => {
            const section: NavSection = {
                id,
                items: items.map(resolve).filter((i): i is NavItem => i !== null),
            };
            if (id !== 'main') section.titleKey = `shell.sections.${id}`;
            return section;
        })
        .filter(s => s.items.length > 0);
}

/** Aplana items y descendientes (orden de documento). */
export function flattenNavItems(items: readonly NavItem[]): NavItem[] {
    return items.flatMap(i => [i, ...(i.children ? flattenNavItems(i.children) : [])]);
}

const matches = (item: NavItem, pathname: string): boolean => {
    if (!item.path) return false;
    if (item.end) return pathname === item.path;
    return pathname === item.path || pathname.startsWith(`${item.path}/`);
};

/** Ids del trail activo (exterior -> interior) para el path mas largo que coincide; `[]` si ninguno. */
export function resolveActiveNav(sections: readonly NavSection[], pathname: string): string[] {
    let best: { len: number; trail: string[] } | null = null;
    const walk = (items: readonly NavItem[], ancestors: string[]) => {
        for (const item of items) {
            const trail = [...ancestors, item.id];
            if (matches(item, pathname) && (!best || item.path!.length > best.len)) {
                best = { len: item.path!.length, trail };
            }
            if (item.children) walk(item.children, trail);
        }
    };
    sections.forEach(s => walk(s.items, []));
    return (best as { len: number; trail: string[] } | null)?.trail ?? [];
}

/** Bottom nav = Inicio + items `mobilePrimary` de main/operacion; drawer = todo lo demas, misma estructura. */
export function splitForMobile(sections: readonly NavSection[]): { primary: NavItem[]; drawer: NavSection[] } {
    const primary: NavItem[] = [];
    const drawer: NavSection[] = [];
    for (const section of sections) {
        const rest: NavItem[] = [];
        for (const item of section.items) {
            if ((section.id === 'main' || section.id === 'operacion') && item.mobilePrimary) primary.push(item);
            else rest.push(item);
        }
        if (rest.length > 0) drawer.push({ ...section, items: rest });
    }
    return { primary, drawer };
}

export function formatBadgeCount(n?: number): string | null {
    if (!n || n <= 0) return null;
    return n > 99 ? '99+' : String(n);
}
