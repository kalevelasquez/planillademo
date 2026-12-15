import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    getMyPermissions: vi.fn(),
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as any,
}));

vi.mock('../services/permissionService', () => ({ permissionService: { getMyPermissions: mocks.getMyPermissions } }));
vi.mock('../utils/logger', () => ({ Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));

import { useOrderApproval } from './useCanApproveOrders';

beforeEach(() => vi.clearAllMocks());

describe('useOrderApproval', () => {
    it('canApprove desde pedidos.can_approve y canDispatch desde despacho.can_view', async () => {
        mocks.getMyPermissions.mockResolvedValue([
            { resource: 'pedidos', can_view: true, can_approve: true },
            { resource: 'despacho', can_view: true },
        ]);
        const { result } = renderHook(() => useOrderApproval());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toEqual({
            canApprove: true, canDispatch: true, canDispatchEdit: false, canDispatchCancel: false, isLoading: false,
        });
    });

    it('sin permiso de despacho: canDispatch=false; sin can_approve: canApprove=false', async () => {
        mocks.getMyPermissions.mockResolvedValue([{ resource: 'pedidos', can_view: true, can_approve: false }]);
        const { result } = renderHook(() => useOrderApproval());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toEqual({
            canApprove: false, canDispatch: false, canDispatchEdit: false, canDispatchCancel: false, isLoading: false,
        });
    });

    it('matriz custom: canDispatchEdit desde despacho.can_edit y canDispatchCancel desde despacho.can_delete (independientes)', async () => {
        mocks.getMyPermissions.mockResolvedValue([
            { resource: 'pedidos', can_view: true, can_approve: false },
            { resource: 'despacho', can_view: true, can_edit: true, can_delete: false },
        ]);
        const { result, rerender } = renderHook(() => useOrderApproval());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toMatchObject({ canDispatch: true, canDispatchEdit: true, canDispatchCancel: false });

        mocks.getMyPermissions.mockResolvedValue([{ resource: 'despacho', can_view: true, can_edit: false, can_delete: true }]);
        mocks.profile = { id: 'u2', tenant_id: 't1', role: 'supervisor', roles: ['supervisor'] };
        rerender();
        await waitFor(() => expect(result.current.canDispatchCancel).toBe(true));
        expect(result.current).toMatchObject({ canDispatch: true, canDispatchEdit: false, canDispatchCancel: true });
        mocks.profile = { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] };
    });

    it('falla al cargar: todo false y deja de cargar', async () => {
        mocks.getMyPermissions.mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useOrderApproval());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toEqual({
            canApprove: false, canDispatch: false, canDispatchEdit: false, canDispatchCancel: false, isLoading: false,
        });
    });
});
