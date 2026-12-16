import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { permissionService, type Permission } from '../../../../services/permissionService';
import { useAuthStore } from '../../../../store/authStore';
import { useCustomersAccess } from './useCustomersAccess';

const perm = (resource: string, over: Partial<Permission> = {}): Permission => ({
    resource, can_view: false, can_create: false, can_edit: false, can_delete: false, can_export: false,
    can_approve: false, view_scope: 'own', edit_scope: 'own', delete_scope: 'own', ...over,
});

const setProfile = (over: Record<string, unknown> | null) =>
    useAuthStore.setState({ profile: over === null ? null : ({ id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'], ...over } as never) });

describe('useCustomersAccess (D4)', () => {
    let spy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { spy = vi.spyOn(permissionService, 'getMyPermissions'); setProfile({}); });
    afterEach(() => vi.restoreAllMocks());

    it('mientras carga: no listo y sin acceso (no se confunde "cargando" con "denegado")', () => {
        spy.mockReturnValue(new Promise(() => {}));
        const { result } = renderHook(() => useCustomersAccess());
        expect(result.current).toEqual({ canView: false, isReady: false });
    });

    it('clientes.can_view -> permitido y listo; una sola llamada con tenant y roles', async () => {
        spy.mockResolvedValue([perm('clientes', { can_view: true })]);
        const { result, rerender } = renderHook(() => useCustomersAccess());
        await waitFor(() => expect(result.current).toEqual({ canView: true, isReady: true }));
        rerender(); rerender();
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith('t1', ['admin']);
    });

    it('sin can_view en clientes (aunque tenga otros permisos) -> denegado pero listo', async () => {
        spy.mockResolvedValue([perm('clientes'), perm('pedidos', { can_view: true })]);
        const { result } = renderHook(() => useCustomersAccess());
        await waitFor(() => expect(result.current).toEqual({ canView: false, isReady: true }));
    });

    it('error al leer permisos -> denegado y listo (nunca skeleton infinito)', async () => {
        spy.mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useCustomersAccess());
        await waitFor(() => expect(result.current).toEqual({ canView: false, isReady: true }));
    });

    it('sin sesion (sin tenant/roles): denegado y listo sin consultar', () => {
        setProfile(null);
        const { result } = renderHook(() => useCustomersAccess());
        expect(result.current).toEqual({ canView: false, isReady: true });
        expect(spy).not.toHaveBeenCalled();
    });

    it('roles se toman de profile.roles normalizados; si faltan, de profile.role', async () => {
        spy.mockResolvedValue([perm('clientes', { can_view: true })]);
        setProfile({ roles: undefined, role: 'Vendedor ' });
        const { result } = renderHook(() => useCustomersAccess());
        await waitFor(() => expect(result.current.isReady).toBe(true));
        expect(spy).toHaveBeenCalledWith('t1', ['vendedor']);
    });
});
