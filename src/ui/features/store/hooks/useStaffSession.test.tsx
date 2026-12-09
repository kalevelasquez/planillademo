import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('../../../../config/supabaseClient', () => ({ supabase: { auth: { getSession } } }));

import { useStaffSession, useStaffEmail, isStaffEmail } from './useStaffSession';

beforeEach(() => vi.clearAllMocks());

describe('useStaffSession (solo lectura local de la sesion admin, sin bootstrap)', () => {
    it('false mientras resuelve y true si hay sesion', async () => {
        getSession.mockResolvedValue({ data: { session: { user: { id: 'u' } } } });
        const { result } = renderHook(() => useStaffSession());
        expect(result.current).toBe(false);
        await waitFor(() => expect(result.current).toBe(true));
    });

    it('false si no hay sesion', async () => {
        getSession.mockResolvedValue({ data: { session: null } });
        const { result } = renderHook(() => useStaffSession());
        await waitFor(() => expect(getSession).toHaveBeenCalled());
        expect(result.current).toBe(false);
    });

    it('false si getSession falla (nunca rompe la landing)', async () => {
        getSession.mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useStaffSession());
        await waitFor(() => expect(getSession).toHaveBeenCalled());
        expect(result.current).toBe(false);
    });
});

describe('useStaffEmail (correo de la sesion admin del navegador)', () => {
    it('devuelve el correo normalizado (minusculas, sin espacios) si hay sesion', async () => {
        getSession.mockResolvedValue({ data: { session: { user: { id: 'u', email: ' Ana@X.com ' } } } });
        const { result } = renderHook(() => useStaffEmail());
        expect(result.current).toBeNull();
        await waitFor(() => expect(result.current).toBe('ana@x.com'));
    });

    it('null si no hay sesion o si getSession falla', async () => {
        getSession.mockResolvedValueOnce({ data: { session: null } });
        const a = renderHook(() => useStaffEmail());
        await waitFor(() => expect(getSession).toHaveBeenCalledTimes(1));
        expect(a.result.current).toBeNull();

        getSession.mockRejectedValueOnce(new Error('boom'));
        const b = renderHook(() => useStaffEmail());
        await waitFor(() => expect(getSession).toHaveBeenCalledTimes(2));
        expect(b.result.current).toBeNull();
    });
});

describe('isStaffEmail', () => {
    it('compara sin importar mayusculas ni espacios', () => {
        expect(isStaffEmail(' ANA@x.com', 'ana@x.com')).toBe(true);
        expect(isStaffEmail('otra@x.com', 'ana@x.com')).toBe(false);
    });

    it('sin sesion de empleado nunca bloquea', () => {
        expect(isStaffEmail('ana@x.com', null)).toBe(false);
        expect(isStaffEmail('', null)).toBe(false);
    });
});
