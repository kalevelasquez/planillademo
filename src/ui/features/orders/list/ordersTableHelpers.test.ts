import { describe, it, expect } from 'vitest';
import type { OrderDTO } from '../../../../services/orderService';
import { isAssignableOrder, isSelectableOrder } from './ordersTableHelpers';

const order = (status: string, origin: string | null = 'web') => ({ status, origin }) as unknown as OrderDTO;

describe('isAssignableOrder', () => {
    it.each([
        ['Pending', 'web'], ['Pending', 'interno'], ['Pending', null],
        ['Approved', 'web'], ['Approved', 'interno'], ['In Preparation', 'web'],
    ])('%s (%s) es asignable', (status, origin) => {
        expect(isAssignableOrder(order(status, origin))).toBe(true);
    });

    it.each([['Draft'], ['Delivered'], ['Cancelled']])('%s no es asignable', (status) => {
        expect(isAssignableOrder(order(status))).toBe(false);
    });
});

describe('isSelectableOrder', () => {
    it('con canApprove selecciona Pending/Approved/In Preparation (web o legacy)', () => {
        expect(isSelectableOrder(order('Approved'), true)).toBe(true);
        expect(isSelectableOrder(order('In Preparation', 'interno'), true)).toBe(true);
        expect(isSelectableOrder(order('Pending', 'interno'), true)).toBe(true);
        expect(isSelectableOrder(order('Pending', 'web'), true)).toBe(true);
    });

    it('sin canApprove nada es seleccionable', () => {
        expect(isSelectableOrder(order('Pending', 'web'), false)).toBe(false);
        expect(isSelectableOrder(order('Approved'), false)).toBe(false);
    });

    it('Draft/Delivered/Cancelled no son seleccionables aun con canApprove', () => {
        expect(isSelectableOrder(order('Draft'), true)).toBe(false);
        expect(isSelectableOrder(order('Delivered'), true)).toBe(false);
        expect(isSelectableOrder(order('Cancelled'), true)).toBe(false);
    });
});
