import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';

const countByStatus = vi.fn();
vi.mock('../services/orderService', () => ({
    orderService: { countByStatus: (...a: unknown[]) => countByStatus(...a) },
}));
vi.mock('../utils/logger', () => ({ Logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

let profile: { id: string; tenant_id: string } | null = { id: 'u1', tenant_id: 't1' };
vi.mock('../store/authStore', () => ({
    useAuthStore: () => ({ profile }),
}));

import { useNavBadges } from './useNavBadges';
import { useNavBadgesStore } from '../store/navBadgesStore';

const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={['/inicio']}>{children}</MemoryRouter>
);
const perm = (resource: string) => ({ resource, can_view: true });

describe('useNavBadges', () => {
    beforeEach(() => {
        countByStatus.mockReset();
        countByStatus.mockImplementation(async (_t: string, s: string) => (s === 'Pending' ? 5 : 3));
        profile = { id: 'u1', tenant_id: 't1' };
        useNavBadgesStore.setState({ pendingOrders: undefined, toDispatch: undefined });
    });

    it('al montar refresca y devuelve {pendingOrders,toDispatch}', async () => {
        const { result } = renderHook(() => useNavBadges([perm('pedidos'), perm('despacho')]), { wrapper });
        await waitFor(() => expect(result.current.pendingOrders).toBe(5));
        await waitFor(() => expect(result.current.toDispatch).toBe(6));
        expect(countByStatus).toHaveBeenCalledWith('t1', 'Pending');
        expect(countByStatus).toHaveBeenCalledWith('t1', 'Approved');
        expect(countByStatus).toHaveBeenCalledWith('t1', 'In Preparation');
    });

    it('gating por canView: sin despacho no consulta Approved', async () => {
        const { result } = renderHook(() => useNavBadges([perm('pedidos')]), { wrapper });
        await waitFor(() => expect(result.current.pendingOrders).toBe(5));
        expect(countByStatus).not.toHaveBeenCalledWith('t1', 'Approved');
        expect(countByStatus).not.toHaveBeenCalledWith('t1', 'In Preparation');
        expect(result.current.toDispatch).toBeUndefined();
    });

    it('can_view=false equivale a sin permiso (no consulta nada)', async () => {
        renderHook(() => useNavBadges([{ resource: 'pedidos', can_view: false }]), { wrapper });
        await act(async () => { await Promise.resolve(); });
        expect(countByStatus).not.toHaveBeenCalled();
    });

    it('sin perfil/tenant no consulta', async () => {
        profile = null;
        renderHook(() => useNavBadges([perm('pedidos'), perm('despacho')]), { wrapper });
        await act(async () => { await Promise.resolve(); });
        expect(countByStatus).not.toHaveBeenCalled();
    });

    it('refresca al cambiar el pathname', async () => {
        const { result } = renderHook(
            () => ({ badges: useNavBadges([perm('pedidos')]), navigate: useNavigate() }),
            { wrapper },
        );
        await waitFor(() => expect(result.current.badges.pendingOrders).toBe(5));
        const before = countByStatus.mock.calls.length;

        countByStatus.mockResolvedValue(8);
        act(() => result.current.navigate('/pedidos'));
        await waitFor(() => expect(result.current.badges.pendingOrders).toBe(8));
        expect(countByStatus.mock.calls.length).toBeGreaterThan(before);
    });

    it('si falla la consulta el hook sigue renderizando sin badges', async () => {
        countByStatus.mockRejectedValue(new Error('offline'));
        const { result } = renderHook(() => useNavBadges([perm('pedidos'), perm('despacho')]), { wrapper });
        await waitFor(() => expect(countByStatus).toHaveBeenCalled());
        await act(async () => { await Promise.resolve(); });
        expect(result.current).toEqual({ pendingOrders: undefined, toDispatch: undefined });
    });
});
