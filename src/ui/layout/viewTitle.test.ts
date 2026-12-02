import { describe, it, expect } from 'vitest';
import { resolveViewTitle } from './viewTitle';

const LEAVES = [
    { path: '/pedidos', label: 'Pedidos' },
    { path: '/clientes', label: 'Clientes' },
];

describe('resolveViewTitle', () => {
    it('hoja de navegacion: usa su label', () => {
        expect(resolveViewTitle('/pedidos', LEAVES)).toBe('Pedidos');
    });

    it('/pedidos/web: "Pedidos web" (no "Detalle de Pedido")', () => {
        expect(resolveViewTitle('/pedidos/web', LEAVES)).toBe('Pedidos web');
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
