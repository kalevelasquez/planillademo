import { describe, it, expect } from 'vitest';
import { computeAvailability } from './orderAvailability';

const item = (product_id: string, quantity: number, available_quantity: number, status = 'active') => ({
    product_id,
    quantity,
    products: { id: product_id, available_quantity, status },
});

describe('computeAvailability', () => {
    it('todo disponible -> ok', () => {
        expect(computeAvailability([item('p1', 5, 10), item('p2', 1, 1)])).toEqual({ kind: 'ok' });
    });

    it('cantidad exacta al disponible -> ok (no short)', () => {
        expect(computeAvailability([item('p1', 10, 10)])).toEqual({ kind: 'ok' });
    });

    it('un producto con cantidad mayor al disponible -> short', () => {
        expect(computeAvailability([item('p1', 11, 10), item('p2', 1, 5)])).toEqual({
            kind: 'short', missingProducts: 1, shortProductIds: new Set(['p1']),
        });
    });

    it('lote compartido: dos lineas del mismo producto 6+6 contra 10 -> short (suma)', () => {
        const res = computeAvailability([item('p1', 6, 10), item('p1', 6, 10)]);
        expect(res).toEqual({ kind: 'short', missingProducts: 1, shortProductIds: new Set(['p1']) });
    });

    it('lote compartido 4+5 contra 10 -> ok', () => {
        expect(computeAvailability([item('p1', 4, 10), item('p1', 5, 10)])).toEqual({ kind: 'ok' });
    });

    it('producto inactivo -> short aunque haya stock', () => {
        expect(computeAvailability([item('p1', 1, 100, 'inactive')])).toEqual({
            kind: 'short', missingProducts: 1, shortProductIds: new Set(['p1']),
        });
    });

    it('cuenta productos distintos faltantes', () => {
        const res = computeAvailability([item('p1', 9, 1), item('p2', 9, 1), item('p3', 1, 9)]);
        expect(res).toEqual({ kind: 'short', missingProducts: 2, shortProductIds: new Set(['p1', 'p2']) });
    });

    it('producto desconocido (products null) cuenta como faltante', () => {
        expect(computeAvailability([{ product_id: 'p9', quantity: 1, products: null }])).toEqual({
            kind: 'short', missingProducts: 1, shortProductIds: new Set(['p9']),
        });
    });

    it('sin items -> ok (nada que faltar)', () => {
        expect(computeAvailability([])).toEqual({ kind: 'ok' });
        expect(computeAvailability(undefined)).toEqual({ kind: 'ok' });
    });
});
