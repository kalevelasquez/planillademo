import { describe, it, expect } from 'vitest';
import { isAssignableSeller, summarizeAssignResult } from './assignSeller';

describe('isAssignableSeller', () => {
    it.each([
        [['admin']], [['supervisor']], [['vendedor']], [['despachador', 'vendedor']],
    ])('activo con roles %j es asignable', (role) => {
        expect(isAssignableSeller({ is_active: true, role })).toBe(true);
    });

    it('inactivo no es asignable aunque tenga rol valido', () => {
        expect(isAssignableSeller({ is_active: false, role: ['vendedor'] })).toBe(false);
    });

    it.each([[['despachador']], [[]], [['cliente']]])('activo con roles %j no es asignable', (role) => {
        expect(isAssignableSeller({ is_active: true, role })).toBe(false);
    });

    it('roles anidados/mal formados no rompen', () => {
        expect(isAssignableSeller({ is_active: true, role: undefined as unknown as string[] })).toBe(false);
    });
});

describe('summarizeAssignResult', () => {
    it('cuenta exitos y lista fallos con su codigo', () => {
        const res = summarizeAssignResult([
            { id: 'a', ok: true, code: null, orderNumber: 'PED-1' },
            { id: 'b', ok: false, code: 'WA001', orderNumber: 'PED-2' },
            { id: 'c', ok: true, code: null, orderNumber: 'PED-3' },
            { id: 'd', ok: false, code: 'WA004', orderNumber: null },
        ]);
        expect(res.total).toBe(4);
        expect(res.succeeded).toBe(2);
        expect(res.failed).toEqual([
            { id: 'b', ok: false, code: 'WA001', orderNumber: 'PED-2' },
            { id: 'd', ok: false, code: 'WA004', orderNumber: null },
        ]);
        expect(res.allOk).toBe(false);
    });

    it('todo ok: sin fallos y allOk', () => {
        const res = summarizeAssignResult([{ id: 'a', ok: true, code: null, orderNumber: 'PED-1' }]);
        expect(res).toEqual({ total: 1, succeeded: 1, failed: [], allOk: true });
    });

    it('todo fallido: allOk false', () => {
        const res = summarizeAssignResult([{ id: 'a', ok: false, code: 'WA001', orderNumber: null }]);
        expect(res.succeeded).toBe(0);
        expect(res.allOk).toBe(false);
    });
});
