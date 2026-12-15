import { describe, it, expect } from 'vitest';
import en from '../../public/locales/en/common.json';

/**
 * Namespaces de en/common.json que AUN conservan placeholders "[EN] ..." (deuda previa e
 * independiente del rediseno de Pedidos: modulos de planilla, catalogo, auditoria, etc.).
 * Es un trinquete: solo se puede ENCOGER. Al traducir un namespace, quitarlo de la lista.
 */
const PENDING_TRANSLATION_NAMESPACES = new Set([
    'customers', 'empleados', 'quincenas', 'configuracion', 'empresa', 'asistenteIa', 'permisosMatrix',
    'goLive', 'horasExtras', 'viaticos', 'incapacidades', 'permisos', 'anticipos', 'descuentos',
    'vacaciones', 'reportes', 'exportaciones', 'calculoPlanilla', 'bonificaciones', 'otrosIngresos',
    'descuentoCategorias', 'catalog', 'users', 'auth', 'team', 'audit', 'roles', 'matrix', 'reports',
    'monitoring', 'messages', 'products', 'dispatch',
]);

const placeholders = (obj: unknown, path: string[] = []): string[] =>
    Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
        v && typeof v === 'object'
            ? placeholders(v, [...path, k])
            : typeof v === 'string' && v.startsWith('[EN]') ? [[...path, k].join('.')] : []
    );

describe('en/common.json sin placeholders "[EN]"', () => {
    const all = placeholders(en);

    it('las etiquetas de estado de pedido tienen ingles real', () => {
        const status = en.status as Record<string, string>;
        expect(status).toMatchObject({
            draft: 'Draft',
            pending: 'To approve',
            approved: 'Approved',
            in_preparation: 'In preparation',
            delivered: 'Delivered',
            cancelled: 'Cancelled',
        });
    });

    it('status, common y orders (pantalla de Pedidos) no tienen ningun "[EN]"', () => {
        const mine = all.filter(k => ['status', 'common', 'orders'].includes(k.split('.')[0]));
        expect(mine).toEqual([]);
    });

    it('ningun namespace fuera de la lista de deuda tiene "[EN]" (trinquete)', () => {
        const offenders = all.filter(k => !PENDING_TRANSLATION_NAMESPACES.has(k.split('.')[0]));
        expect(offenders).toEqual([]);
    });

    it('la lista de deuda no esta desactualizada (cada namespace listado aun tiene "[EN]")', () => {
        const withPlaceholders = new Set(all.map(k => k.split('.')[0]));
        const stale = [...PENDING_TRANSLATION_NAMESPACES].filter(ns => !withPlaceholders.has(ns));
        expect(stale).toEqual([]);
    });
});
