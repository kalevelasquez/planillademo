import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { userService, type UserManagementProfile } from '../../../../services/userService';
import { useSellerOptions } from './useSellerOptions';

const user = (id: string, name: string, active: boolean) =>
    ({ id, full_name: name, is_active: active } as unknown as UserManagementProfile);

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

    it('degrades to an empty list on error and without tenant', async () => {
        const spy = vi.spyOn(userService, 'getUsers').mockRejectedValue(new Error('x'));
        const { result } = renderHook(() => useSellerOptions('t1'));
        await waitFor(() => expect(spy).toHaveBeenCalled());
        expect(result.current.sellers).toEqual([]);
        spy.mockClear();
        renderHook(() => useSellerOptions(''));
        expect(spy).not.toHaveBeenCalled();
    });
});
