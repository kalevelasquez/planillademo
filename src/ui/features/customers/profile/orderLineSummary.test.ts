import { describe, it, expect } from 'vitest';
import { summarizeLines } from './orderLineSummary';

const line = (quantity: number, name: string | null, caliber: string | null = null, quality: string | null = null, product_id = 'p') => ({
    quantity, product_id, products: name === null ? null : { name, caliber, quality },
});

describe('summarizeLines (ACP-07)', () => {
    it('escenario: Manzana 100 x3, Manzana 100 x2 (otro lote), Pera 80 x1 -> 2 productos, 6 cajas', () => {
        const items = [line(3, 'Manzana', '100', 'A', 'lote1'), line(2, 'Manzana', '100', 'A', 'lote2'), line(1, 'Pera', '80', 'A', 'lote3')];
        expect(summarizeLines(items)).toEqual({ products: 2, boxes: 6 });
    });

    it('nombre/calibre/calidad distintos son productos distintos; comparacion sin mayusculas ni espacios sobrantes', () => {
        const items = [line(1, 'Manzana', '100'), line(1, ' manzana ', '100'), line(1, 'Manzana', '120'), line(1, 'Manzana', '100', 'Extra')];
        expect(summarizeLines(items)).toEqual({ products: 3, boxes: 4 });
    });

    it('sin embed de producto cae al product_id: mismo id cuenta una vez, ids distintos suman', () => {
        const items = [line(2, null, null, null, 'x1'), line(3, null, null, null, 'x1'), line(1, null, null, null, 'x2')];
        expect(summarizeLines(items)).toEqual({ products: 2, boxes: 6 });
    });

    it('lista vacia: 0 productos y 0 cajas', () => {
        expect(summarizeLines([])).toEqual({ products: 0, boxes: 0 });
    });
});
