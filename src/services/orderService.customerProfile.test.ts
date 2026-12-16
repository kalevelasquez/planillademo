import { describe, it, expect, vi, beforeEach } from 'vitest';

type Result = { data?: unknown; error?: unknown; count?: number | null };
const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
const queue: Result[] = [];

vi.mock('./authService', () => ({
    supabase: {
        from: (table: string) => {
            const ops: Array<[string, unknown[]]> = [];
            calls.push({ table, ops });
            const b: Record<string, unknown> = {};
            for (const m of ['select', 'eq', 'neq', 'in', 'order', 'range']) {
                b[m] = (...args: unknown[]) => { ops.push([m, args]); return b; };
            }
            b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
                Promise.resolve(queue.shift() ?? { data: [], error: null, count: 0 }).then(resolve, reject);
            return b;
        },
    },
}));

import { orderService, ORDER_LIST_SELECT } from './orderService';

const opsOf = (call: number, name: string) => calls[call].ops.filter(([n]) => n === name).map(([, a]) => a);
const rows = (n: number, amount = 1) => Array.from({ length: n }, (_, i) => ({ created_at: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T18:00:00Z`, total_amount: amount }));

beforeEach(() => { calls.length = 0; queue.length = 0; });

describe('orderService.getCustomerSaleFacts (D5)', () => {
    it('una pagina corta: una sola consulta con estados de venta (D2), orden estable y rango 0-999', async () => {
        queue.push({ data: rows(3, 10), error: null });
        const facts = await orderService.getCustomerSaleFacts('c1');
        expect(calls).toHaveLength(1);
        expect(calls[0].table).toBe('orders');
        expect(opsOf(0, 'select')).toEqual([['created_at,total_amount']]);
        expect(opsOf(0, 'eq')).toEqual([['customer_id', 'c1']]);
        expect(opsOf(0, 'in')).toEqual([['status', ['Approved', 'In Preparation', 'Delivered']]]);
        expect(opsOf(0, 'order')).toEqual([['created_at', { ascending: true }], ['id', { ascending: true }]]);
        expect(opsOf(0, 'range')).toEqual([[0, 999]]);
        expect(facts).toHaveLength(3);
        expect(facts[0]).toEqual({ created_at: '2026-11-01T18:00:00Z', total_amount: 10 });
    });

    it('1250 filas: pide 1000 y luego 250 y devuelve las 1250 (supera el tope de PostgREST)', async () => {
        queue.push({ data: rows(1000, 2), error: null }, { data: rows(250, 1), error: null });
        const facts = await orderService.getCustomerSaleFacts('c1');
        expect(calls).toHaveLength(2);
        expect(calls.map((_, i) => opsOf(i, 'range')[0])).toEqual([[0, 999], [1000, 1999]]);
        expect(facts).toHaveLength(1250);
        expect(facts.reduce((s, f) => s + f.total_amount, 0)).toBe(2250);
    });

    it('exactamente 1000 filas obliga a pedir una segunda pagina (vacia) para confirmar el final', async () => {
        queue.push({ data: rows(1000), error: null }, { data: [], error: null });
        expect(await orderService.getCustomerSaleFacts('c1')).toHaveLength(1000);
        expect(calls).toHaveLength(2);
    });

    it('sin pedidos de venta devuelve lista vacia; total_amount numerico en string se convierte', async () => {
        queue.push({ data: [{ created_at: '2026-11-01T18:00:00Z', total_amount: '12.50' }], error: null });
        expect(await orderService.getCustomerSaleFacts('c1')).toEqual([{ created_at: '2026-11-01T18:00:00Z', total_amount: 12.5 }]);
        queue.push({ data: null, error: null });
        expect(await orderService.getCustomerSaleFacts('c2')).toEqual([]);
    });

    it('error en cualquier pagina rechaza', async () => {
        const err = new Error('boom');
        queue.push({ data: rows(1000), error: null }, { data: null, error: err });
        await expect(orderService.getCustomerSaleFacts('c1')).rejects.toBe(err);
    });
});

describe('orderService.getCustomerOrderHistory (D6)', () => {
    it('pagina 2 de 10 = filas 10-19; sin Draft; mas reciente primero; count exact; embed de items', async () => {
        queue.push({ data: [{ id: 'o1' }], count: 25, error: null });
        const r = await orderService.getCustomerOrderHistory('t1', 'c1', 2, 10);
        expect(calls).toHaveLength(1);
        expect(calls[0].table).toBe('orders');
        const [select, opts] = opsOf(0, 'select')[0] as [string, unknown];
        expect(select.startsWith(ORDER_LIST_SELECT)).toBe(true);
        expect(select).toContain('order_items(quantity, product_id, products(name, caliber, quality))');
        expect(opts).toEqual({ count: 'exact' });
        expect(opsOf(0, 'eq')).toEqual([['tenant_id', 't1'], ['customer_id', 'c1']]);
        expect(opsOf(0, 'neq')).toEqual([['status', 'Draft']]);
        // `id` desempata pedidos con el mismo created_at: sin el, una fila podria duplicarse/saltarse entre paginas.
        expect(opsOf(0, 'order')).toEqual([['created_at', { ascending: false }], ['id', { ascending: false }]]);
        expect(opsOf(0, 'range')).toEqual([[10, 19]]);
        expect(r).toEqual({ data: [{ id: 'o1' }], count: 25 });
    });

    it('pagina 1 = filas 0-9 por defecto; count null -> 0; data null -> []', async () => {
        queue.push({ data: null, count: null, error: null });
        expect(await orderService.getCustomerOrderHistory('t1', 'c1', 1)).toEqual({ data: [], count: 0 });
        expect(opsOf(0, 'range')).toEqual([[0, 9]]);
    });

    it('error rechaza', async () => {
        const err = new Error('boom');
        queue.push({ data: null, count: null, error: err });
        await expect(orderService.getCustomerOrderHistory('t1', 'c1', 1)).rejects.toBe(err);
    });
});
