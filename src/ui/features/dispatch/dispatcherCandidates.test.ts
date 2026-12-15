import { describe, it, expect } from 'vitest';
import { isDispatcherCandidate } from './dispatcherCandidates';

const user = (role: string[], is_active = true) => ({ is_active, role });

describe('isDispatcherCandidate', () => {
    it('activo con despachador, admin o supervisor -> candidato', () => {
        expect(isDispatcherCandidate(user(['despachador']))).toBe(true);
        expect(isDispatcherCandidate(user(['admin']))).toBe(true);
        expect(isDispatcherCandidate(user(['supervisor']))).toBe(true);
    });

    it('vendedor puro NO es candidato', () => {
        expect(isDispatcherCandidate(user(['vendedor']))).toBe(false);
    });

    it('multi-rol: vendedor + despachador SI', () => {
        expect(isDispatcherCandidate(user(['vendedor', 'despachador']))).toBe(true);
    });

    it('inactivo NO, aunque tenga rol valido', () => {
        expect(isDispatcherCandidate(user(['admin'], false))).toBe(false);
    });

    it('roles vacios o faltantes -> false sin romper; normaliza mayusculas', () => {
        expect(isDispatcherCandidate(user([]))).toBe(false);
        expect(isDispatcherCandidate({ is_active: true, role: undefined as unknown as string[] })).toBe(false);
        expect(isDispatcherCandidate(user(['Despachador']))).toBe(true);
    });
});
