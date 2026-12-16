import { describe, it, expect } from 'vitest';
import { sellerBarPercents } from './sellerBars';

const row = (total_sales: number) => ({ seller_id: String(total_sales), seller_name: 'x', orders_count: 1, total_sales, avg_ticket: total_sales });

describe('sellerBarPercents', () => {
    it('el mayor es 100 y el resto es proporcional', () => {
        expect(sellerBarPercents([row(300), row(150), row(0)])).toEqual([100, 50, 0]);
    });
    it('todo en cero -> 0s (sin NaN)', () => {
        expect(sellerBarPercents([row(0), row(0)])).toEqual([0, 0]);
    });
    it('un total positivo pequenio se ve: minimo 1% (cero sigue en 0)', () => {
        expect(sellerBarPercents([row(10000), row(4), row(0)])).toEqual([100, 1, 0]);
    });
    it('vacio -> []', () => {
        expect(sellerBarPercents([])).toEqual([]);
    });
});
