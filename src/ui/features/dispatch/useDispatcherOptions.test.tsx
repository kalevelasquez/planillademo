import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { userService, type UserManagementProfile } from '../../../services/userService';
import { useDispatcherOptions } from './useDispatcherOptions';

const user = (id: string, name: string, role: string[], active = true) =>
    ({ id, full_name: name, is_active: active, role } as unknown as UserManagementProfile);

describe('useDispatcherOptions', () => {
    afterEach(() => vi.restoreAllMocks());

    it('solo activos admin/supervisor/despachador (NO vendedor) desde user_profiles', async () => {
        const spy = vi.spyOn(userService, 'getUsers').mockResolvedValue({
            data: [
                user('u1', 'Ana', ['admin']),
                user('u2', 'Beto', ['supervisor']),
                user('u3', 'Carla', ['despachador']),
                user('u4', 'Dani', ['vendedor']),
                user('u5', 'Eli', ['despachador'], false),
                user('u6', 'Fer', ['vendedor', 'despachador']),
            ],
            count: 6,
        });
        const { result } = renderHook(() => useDispatcherOptions('t1'));

        await waitFor(() => expect(result.current.options).toHaveLength(4));
        expect(result.current.options).toEqual([
            { id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Beto' }, { id: 'u3', name: 'Carla' }, { id: 'u6', name: 'Fer' },
        ]);
        expect(spy).toHaveBeenCalledWith('t1');
        expect(spy).toHaveBeenCalledTimes(1);
    });

    it('error o sin tenant: lista vacia, sin consultar', async () => {
        const spy = vi.spyOn(userService, 'getUsers').mockRejectedValue(new Error('x'));
        const { result } = renderHook(() => useDispatcherOptions('t1'));
        await waitFor(() => expect(spy).toHaveBeenCalled());
        expect(result.current.options).toEqual([]);

        spy.mockClear();
        renderHook(() => useDispatcherOptions(''));
        expect(spy).not.toHaveBeenCalled();
    });
});
