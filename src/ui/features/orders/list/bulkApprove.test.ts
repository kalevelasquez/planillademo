import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../services/authService', () => ({ supabase: {} }));

import { runBulkApprove } from './bulkApprove';
import { WebOrderError } from '../../../../services/orderService';

const o = (id: string, created_at: string, origin: 'web' | 'interno' = 'web') => ({
    id, order_number: `PED-${id}`, created_at, origin, status: 'Pending',
});

describe('runBulkApprove', () => {
    it('3 pedidos, el 2do falla -> 2 aprobados, 1 fallido y sigue con el 3ro', async () => {
        const approve = vi.fn(async (id: string) => {
            if (id === 'b') throw new WebOrderError('insufficient_stock', 'orders.web.insufficientStock', 'detalle WA002');
            return id;
        });
        const res = await runBulkApprove(
            [o('a', '2026-01-01T10:00:00Z'), o('b', '2026-01-01T11:00:00Z'), o('c', '2026-01-01T12:00:00Z')],
            approve
        );
        expect(approve.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c']);
        expect(res.approved.map((r) => r.id)).toEqual(['a', 'c']);
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].ref).toEqual({ id: 'b', orderNumber: 'PED-b' });
        expect(res.failed[0].error.kind).toBe('insufficient_stock');
        expect(res.failed[0].error.serverMessage).toBe('detalle WA002');
        expect(res.failed[0].notApprovable).toBe(false);
        expect(res.aborted).toBe(false);
    });

    it('seleccion en orden arbitrario -> aprueba por created_at ascendente', async () => {
        const approve = vi.fn(async (id: string) => id);
        await runBulkApprove(
            [o('late', '2026-03-01T00:00:00Z'), o('early', '2026-01-01T00:00:00Z'), o('mid', '2026-02-01T00:00:00Z')],
            approve
        );
        expect(approve.mock.calls.map((c) => c[0])).toEqual(['early', 'mid', 'late']);
    });

    it('pedido interno legacy: no llama al RPC y se reporta como no aprobable', async () => {
        const approve = vi.fn(async (id: string) => id);
        const res = await runBulkApprove([o('w', '2026-01-01T00:00:00Z'), o('i', '2026-01-02T00:00:00Z', 'interno')], approve);
        expect(approve).toHaveBeenCalledTimes(1);
        expect(approve).toHaveBeenCalledWith('w');
        expect(res.approved.map((r) => r.id)).toEqual(['w']);
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].ref.id).toBe('i');
        expect(res.failed[0].notApprovable).toBe(true);
        expect(res.failed[0].error.i18nKey).toBe('orders.list.legacyPendingReason');
    });

    it('errores no tipados (red) se mapean a generic', async () => {
        const approve = vi.fn(async () => { throw new Error('network'); });
        const res = await runBulkApprove([o('a', '2026-01-01T00:00:00Z')], approve);
        expect(res.failed[0].error.kind).toBe('generic');
    });

    it('errores crudos con codigo de BD se mapean con toWebOrderError', async () => {
        const approve = vi.fn(async () => { throw { code: 'WA001', message: 'x' }; });
        const res = await runBulkApprove([o('a', '2026-01-01T00:00:00Z')], approve);
        expect(res.failed[0].error.kind).toBe('invalid_status');
    });

    it('abort entre pedidos -> aborted true y no procesa el resto', async () => {
        const ctrl = new AbortController();
        const approve = vi.fn(async (id: string) => { if (id === 'a') ctrl.abort(); return id; });
        const res = await runBulkApprove(
            [o('a', '2026-01-01T00:00:00Z'), o('b', '2026-01-02T00:00:00Z')],
            approve,
            { signal: ctrl.signal }
        );
        expect(approve.mock.calls.map((c) => c[0])).toEqual(['a']);
        expect(res.approved.map((r) => r.id)).toEqual(['a']);
        expect(res.aborted).toBe(true);
    });

    it('signal ya abortado antes de empezar -> no aprueba ninguno', async () => {
        const ctrl = new AbortController();
        ctrl.abort();
        const approve = vi.fn(async (id: string) => id);
        const res = await runBulkApprove([o('a', '2026-01-01T00:00:00Z')], approve, { signal: ctrl.signal });
        expect(approve).not.toHaveBeenCalled();
        expect(res).toEqual({ approved: [], failed: [], aborted: true });
    });

    it('onProgress se invoca por cada pedido procesado (incluye fallidos y legacy)', async () => {
        const approve = vi.fn(async (id: string) => { if (id === 'b') throw new Error('x'); return id; });
        const onProgress = vi.fn();
        await runBulkApprove(
            [o('a', '2026-01-01T00:00:00Z'), o('b', '2026-01-02T00:00:00Z'), o('c', '2026-01-03T00:00:00Z', 'interno')],
            approve,
            { onProgress }
        );
        expect(onProgress.mock.calls.map((c) => c[0])).toEqual([
            { done: 1, total: 3 }, { done: 2, total: 3 }, { done: 3, total: 3 },
        ]);
    });

    it('es secuencial: el siguiente no arranca hasta que termina el anterior', async () => {
        const log: string[] = [];
        const approve = async (id: string) => {
            log.push(`start-${id}`);
            await new Promise((r) => setTimeout(r, 5));
            log.push(`end-${id}`);
            return id;
        };
        await runBulkApprove([o('a', '2026-01-01T00:00:00Z'), o('b', '2026-01-02T00:00:00Z')], approve);
        expect(log).toEqual(['start-a', 'end-a', 'start-b', 'end-b']);
    });

    it('no muta el arreglo de entrada', async () => {
        const input = [o('late', '2026-03-01T00:00:00Z'), o('early', '2026-01-01T00:00:00Z')];
        await runBulkApprove(input, async (id) => id);
        expect(input.map((x) => x.id)).toEqual(['late', 'early']);
    });
});
