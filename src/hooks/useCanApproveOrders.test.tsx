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
        expect(result.current).toEqual({ canApprove: true, canDispatch: true, isLoading: false });
    });

    it('sin permiso de despacho: canDispatch=false; sin can_approve: canApprove=false', async () => {
        mocks.getMyPermissions.mockResolvedValue([{ resource: 'pedidos', can_view: true, can_approve: false }]);
        const { result } = renderHook(() => useOrderApproval());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toEqual({ canApprove: false, canDispatch: false, isLoading: false });
    });

    it('falla al cargar: todo false y deja de cargar', async () => {
        mocks.getMyPermissions.mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useOrderApproval());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toEqual({ canApprove: false, canDispatch: false, isLoading: false });
    });
});
