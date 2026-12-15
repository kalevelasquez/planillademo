import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { userService, type UserManagementProfile } from '../../../../services/userService';
import { useSellerOptions } from './useSellerOptions';

const user = (id: string, name: string, active: boolean, role: string[] = ['vendedor']) =>
    ({ id, full_name: name, is_active: active, role } as unknown as UserManagementProfile);

describe('useSellerOptions', () => {
    afterEach(() => vi.restoreAllMocks());

    it('returns only active users as {id, name}', async () => {
        const spy = vi.spyOn(userService, 'getUsers').mockResolvedValue({
            data: [user('u1', 'Ana', true), user('u2', 'Beto', false), user('u3', 'Carla', true)], count: 3,
        });
        const { result } = renderHook(() => useSellerOptions('t1'));
        await waitFor(() => expect(result.current.sellers).toHaveLength(2));
        expect(result.current.sellers).toEqual([{ id: 'u1', name: 'Ana' }, { id: 'u3', name: 'Carla' }]);
        expect(spy).toHaveBeenCalledWith('t1');
    });

    it('assignableSellers: solo activos con rol admin/supervisor/vendedor, de una sola consulta', async () => {
        const spy = vi.spyOn(userService, 'getUsers').mockResolvedValue({
            data: [
                user('u1', 'Ana', true, ['vendedor']),
                user('u2', 'Beto', true, ['despachador']),
                user('u3', 'Carla', false, ['admin']),
                user('u4', 'Dani', true, ['despachador', 'supervisor']),
            ],
            count: 4,
        });
        const { result } = renderHook(() => useSellerOptions('t1'));
        await waitFor(() => expect(result.current.sellers).toHaveLength(3));
        expect(result.current.sellers.map(s => s.id)).toEqual(['u1', 'u2', 'u4']);
        expect(result.current.assignableSellers).toEqual([{ id: 'u1', name: 'Ana' }, { id: 'u4', name: 'Dani' }]);
        expect(spy).toHaveBeenCalledTimes(1);
    });

    it('degrades to an empty list on error and without tenant', async () => {
        const spy = vi.spyOn(userService, 'getUsers').mockRejectedValue(new Error('x'));
        const { result } = renderHook(() => useSellerOptions('t1'));
        await waitFor(() => expect(spy).toHaveBeenCalled());
        expect(result.current.sellers).toEqual([]);
        expect(result.current.assignableSellers).toEqual([]);
        spy.mockClear();
        renderHook(() => useSellerOptions(''));
        expect(spy).not.toHaveBeenCalled();
    });
});
