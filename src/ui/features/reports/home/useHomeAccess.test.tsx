import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { permissionService, type Permission } from '../../../../services/permissionService';
import { useHomeAccess } from './useHomeAccess';

const perm = (resource: string, over: Partial<Permission> = {}): Permission => ({
    resource, can_view: false, can_create: false, can_edit: false, can_delete: false, can_export: false,
    can_approve: false, view_scope: 'own', edit_scope: 'own', delete_scope: 'own', ...over,
});

describe('useHomeAccess (matriz I1)', () => {
    let spy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { spy = vi.spyOn(permissionService, 'getMyPermissions'); });
    afterEach(() => vi.restoreAllMocks());

    const load = async (perms: Permission[], roles = ['admin']) => {
        spy.mockResolvedValue(perms);
        const hook = renderHook(() => useHomeAccess({ tenantId: 't1', roles }));
        await waitFor(() => expect(hook.result.current.isReady).toBe(true));
        return hook;
    };

    it('admin: todo habilitado, una sola llamada a getMyPermissions', async () => {
        const { result, rerender } = await load([
            perm('pedidos', { can_view: true, can_approve: true }), perm('despacho', { can_view: true }), perm('inventario', { can_view: true }),
        ]);
        expect(result.current.access).toEqual({ approveOrders: true, dispatch: true, inventory: true, orders: true });
        rerender(); rerender();
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith('t1', ['admin']);
    });

    it('despachador: solo Por preparar', async () => {
        const { result } = await load([perm('despacho', { can_view: true })], ['despachador']);
        expect(result.current.access).toEqual({ approveOrders: false, dispatch: true, inventory: false, orders: false });
    });

    it('vendedor: pedidos.can_view sin can_approve', async () => {
        const { result } = await load([perm('pedidos', { can_view: true }), perm('inventario', { can_view: true })], ['vendedor']);
        expect(result.current.access).toEqual({ approveOrders: false, dispatch: false, inventory: true, orders: true });
    });

    it('Por aprobar depende solo de can_approve, no de can_view', async () => {
        const { result } = await load([perm('pedidos', { can_approve: true })]);
        expect(result.current.access.approveOrders).toBe(true);
        expect(result.current.access.orders).toBe(false);
    });

    it('sin permisos: todo falso pero listo', async () => {
        const { result } = await load([]);
        expect(result.current.access).toEqual({ approveOrders: false, dispatch: false, inventory: false, orders: false });
    });

    it('antes de cargar: no listo y todo falso', () => {
        spy.mockReturnValue(new Promise(() => {}));
        const { result } = renderHook(() => useHomeAccess({ tenantId: 't1', roles: ['admin'] }));
        expect(result.current.isReady).toBe(false);
        expect(result.current.access.orders).toBe(false);
    });

    it('W4: sin tenant o sin roles no consulta y se asienta: listo, sin acceso, sin error (nunca skeleton infinito)', () => {
        const { result } = renderHook(() => useHomeAccess({ tenantId: '', roles: [] }));
        expect(spy).not.toHaveBeenCalled();
        expect(result.current.isReady).toBe(true);
        expect(result.current.access).toEqual({ approveOrders: false, dispatch: false, inventory: false, orders: false });
        expect(result.current.error).toBeNull();
    });

    it('W4: con tenant pero sin roles (perfil sin roles) tambien se asienta sin consultar', () => {
        const { result } = renderHook(() => useHomeAccess({ tenantId: 't1', roles: [] }));
        expect(spy).not.toHaveBeenCalled();
        expect(result.current.isReady).toBe(true);
        expect(result.current.error).toBeNull();
    });

    it('W4: retry() tras un fallo vuelve a pedir permisos (no listo mientras tanto) y se recupera', async () => {
        const boom = new Error('x');
        spy.mockRejectedValueOnce(boom).mockResolvedValueOnce([perm('despacho', { can_view: true })]);
        const { result } = renderHook(() => useHomeAccess({ tenantId: 't1', roles: ['admin'] }));
        await waitFor(() => expect(result.current.error).toBe(boom));
        act(() => { result.current.retry(); });
        expect(result.current.isReady).toBe(false);
        await waitFor(() => expect(result.current.isReady).toBe(true));
        expect(result.current.error).toBeNull();
        expect(result.current.access.dispatch).toBe(true);
        expect(spy).toHaveBeenCalledTimes(2);
    });

    it('si falla getMyPermissions: listo, todo falso y error expuesto', async () => {
        const boom = new Error('x');
        spy.mockRejectedValue(boom);
        const { result } = renderHook(() => useHomeAccess({ tenantId: 't1', roles: ['admin'] }));
        await waitFor(() => expect(result.current.isReady).toBe(true));
        expect(result.current.error).toBe(boom);
        expect(result.current.access.orders).toBe(false);
    });
});
