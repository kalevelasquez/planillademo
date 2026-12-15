import { describe, it, expect } from 'vitest';
import { resolveViewTitle } from './viewTitle';
import { buildNavSections, flattenNavItems } from './navSections';

const LEAVES = [
    { path: '/pedidos', label: 'Pedidos' },
    { path: '/clientes', label: 'Clientes' },
];

describe('resolveViewTitle', () => {
    it('hoja de navegacion: usa su label', () => {
        expect(resolveViewTitle('/pedidos', LEAVES)).toBe('Pedidos');
    });

    it('/pedidos/web (redirige a Por aprobar): titulo "Pedidos", ya no "Pedidos web" ni "Detalle de Pedido"', () => {
        expect(resolveViewTitle('/pedidos/web', LEAVES)).toBe('Pedidos');
    });

    it('/pedidos/:id sigue siendo "Detalle de Pedido"', () => {
        expect(resolveViewTitle('/pedidos/abc-123', LEAVES)).toBe('Detalle de Pedido');
    });

    it('otras rutas fijas y desconocidas', () => {
        expect(resolveViewTitle('/perfil', LEAVES)).toBe('Mi Perfil');
        expect(resolveViewTitle('/catalogo', LEAVES)).toBe('Catálogo Rápido');
        expect(resolveViewTitle('/nada', LEAVES)).toBe('');
    });
});

describe('resolveViewTitle: fallback por prefijo sobre el modelo de nav', () => {
    const NAV_LEAVES = flattenNavItems(
        buildNavSections(
            ['pedidos', 'clientes', 'inventario', 'despacho', 'planilla_empleados', 'usuarios', 'roles', 'auditoria', 'monitoreo', 'reportes', 'config']
                .map(resource => ({ resource, can_view: true })),
            ['admin'],
            { dev: true },
        ).flatMap(s => s.items),
    ).flatMap(i => (i.path ? [{ path: i.path, label: `T:${i.id}`, end: i.end }] : []));

    it('/equipo y /planilla/vacaciones tienen titulo', () => {
        expect(resolveViewTitle('/equipo', NAV_LEAVES)).toBe('T:equipo');
        expect(resolveViewTitle('/planilla/vacaciones', NAV_LEAVES)).toBe('T:vacaciones');
    });

    it('rutas anidadas: prefijo mas largo', () => {
        expect(resolveViewTitle('/administrar/roles/Admin', NAV_LEAVES)).toBe('T:roles');
        expect(resolveViewTitle('/planilla/configuracion/empresa', NAV_LEAVES)).toBe('T:config-planilla');
        expect(resolveViewTitle('/planilla/historial/abc', NAV_LEAVES)).toBe('T:historial');
    });

    it('/planilla (end) no captura rutas planilla desconocidas', () => {
        expect(resolveViewTitle('/planilla', NAV_LEAVES)).toBe('T:quincenas');
        expect(resolveViewTitle('/planilla/zzz', NAV_LEAVES)).toBe('');
    });

    it('rutas fijas siguen ganando; desconocida -> vacio', () => {
        expect(resolveViewTitle('/pedidos/abc-123', NAV_LEAVES)).toBe('Detalle de Pedido');
        expect(resolveViewTitle('/pedidos/web', NAV_LEAVES)).toBe(NAV_LEAVES.find(l => l.path === '/pedidos')!.label);
        expect(resolveViewTitle('/perfil', NAV_LEAVES)).toBe('Mi Perfil');
        expect(resolveViewTitle('/nada', NAV_LEAVES)).toBe('');
    });
});
