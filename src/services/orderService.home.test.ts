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
            for (const m of ['select', 'eq', 'neq', 'in', 'gte', 'lte', 'order', 'limit']) {
                b[m] = (...args: unknown[]) => { ops.push([m, args]); return b; };
            }
            b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
                Promise.resolve(queue.shift() ?? { data: [], error: null, count: 0 }).then(resolve, reject);
            return b;
        },
    },
}));

import { orderService } from './orderService';

const ops = (name: string) => calls[0].ops.filter(([n]) => n === name).map(([, a]) => a);

beforeEach(() => { calls.length = 0; queue.length = 0; });

describe('orderService.getPendingSummary', () => {
    it('una sola consulta: count exact + limit 1 del Pending mas antiguo', async () => {
        queue.push({ data: [{ id: 'o1', created_at: '2026-12-07T10:00:00Z', origin: 'web', channel: 'tienda' }], count: 3, error: null });
        const r = await orderService.getPendingSummary('t1');
        expect(calls).toHaveLength(1);
        expect(calls[0].table).toBe('orders');
        expect(ops('select')).toEqual([['id,created_at,origin,channel', { count: 'exact' }]]);
        expect(ops('eq')).toEqual([['tenant_id', 't1'], ['status', 'Pending']]);
        expect(ops('order')).toEqual([['created_at', { ascending: true }]]);
        expect(ops('limit')).toEqual([[1]]);
        expect(r).toEqual({ count: 3, oldest: { id: 'o1', created_at: '2026-12-07T10:00:00Z', origin: 'web', channel: 'tienda' } });
    });
    it('sin pendientes -> count 0 y oldest null (count null tolerado)', async () => {
        queue.push({ data: [], count: null, error: null });
        expect(await orderService.getPendingSummary('t2')).toEqual({ count: 0, oldest: null });
        expect(ops('eq')).toContainEqual(['tenant_id', 't2']);
    });
    it('error -> rechaza', async () => {
        const err = new Error('boom');
        queue.push({ data: null, count: null, error: err });
        await expect(orderService.getPendingSummary('t1')).rejects.toBe(err);
    });
});

describe('orderService.countSalesOrders', () => {
    it('head count de estados de venta (D2) dentro de la ventana', async () => {
        queue.push({ count: 12, error: null });
        const n = await orderService.countSalesOrders('t1', '2026-12-08T06:00:00.000Z', '2026-12-15T05:59:59.999Z');
        expect(ops('select')).toEqual([['id', { count: 'exact', head: true }]]);
        expect(ops('eq')).toEqual([['tenant_id', 't1']]);
        expect(ops('in')).toEqual([['status', ['Approved', 'In Preparation', 'Delivered']]]);
        expect(ops('gte')).toEqual([['created_at', '2026-12-08T06:00:00.000Z']]);
        expect(ops('lte')).toEqual([['created_at', '2026-12-15T05:59:59.999Z']]);
        expect(n).toBe(12);
    });
    it('usa los argumentos recibidos y count null -> 0', async () => {
        queue.push({ count: null, error: null });
        expect(await orderService.countSalesOrders('t9', 'a', 'b')).toBe(0);
        expect(ops('eq')).toEqual([['tenant_id', 't9']]);
        expect(ops('gte')).toEqual([['created_at', 'a']]);
    });
    it('error -> rechaza', async () => {
        const err = new Error('x');
        queue.push({ count: null, error: err });
        await expect(orderService.countSalesOrders('t', 'a', 'b')).rejects.toBe(err);
    });
});

describe('orderService.getRecentOrders', () => {
    it('excluye Draft, mas reciente primero, limita y aplana el cliente', async () => {
        queue.push({
            data: [
                { id: 'a', order_number: 'PED-2', created_at: '2026-12-14T10:00:00Z', status: 'Cancelled', total_amount: 50, customers: { business_name: 'Tienda Sol' } },
                { id: 'b', order_number: 'PED-1', created_at: '2026-12-13T10:00:00Z', status: 'Approved', total_amount: 80.5, customers: null },
            ],
            error: null,
        });
        const rows = await orderService.getRecentOrders('t1', 5);
        expect(ops('select')).toEqual([['id,order_number,created_at,status,total_amount,customers(business_name)']]);
        expect(ops('eq')).toEqual([['tenant_id', 't1']]);
        expect(ops('neq')).toEqual([['status', 'Draft']]);
        expect(ops('order')).toEqual([['created_at', { ascending: false }]]);
        expect(ops('limit')).toEqual([[5]]);
        expect(rows).toEqual([
            { id: 'a', order_number: 'PED-2', created_at: '2026-12-14T10:00:00Z', status: 'Cancelled', total_amount: 50, customer_name: 'Tienda Sol' },
            { id: 'b', order_number: 'PED-1', created_at: '2026-12-13T10:00:00Z', status: 'Approved', total_amount: 80.5, customer_name: null },
        ]);
    });
    it('limite por defecto 5 y cliente como arreglo', async () => {
        queue.push({ data: [{ id: 'c', order_number: 'P', created_at: 'x', status: 'Pending', total_amount: 1, customers: [{ business_name: 'Z' }] }], error: null });
        const rows = await orderService.getRecentOrders('t1');
        expect(ops('limit')).toEqual([[5]]);
        expect(rows[0].customer_name).toBe('Z');
    });
    it('error -> rechaza', async () => {
        const err = new Error('x');
        queue.push({ data: null, error: err });
        await expect(orderService.getRecentOrders('t')).rejects.toBe(err);
    });
});
