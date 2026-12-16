import { describe, it, expect, vi } from 'vitest';
import { runBulkAssign } from './customerBulkAssign';

const T = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, business_name: `Cliente ${i + 1}` }));

describe('runBulkAssign (ACL-10, D6)', () => {
    it('todos ok: asigna cada cliente con el vendedor elegido, en orden, y no hay fallos', async () => {
        const assign = vi.fn().mockResolvedValue(undefined);
        const res = await runBulkAssign(T(3), 's1', assign);
        expect(assign.mock.calls).toEqual([['c1', 's1'], ['c2', 's1'], ['c3', 's1']]);
        expect(res).toEqual({ succeeded: 3, failed: [], aborted: false });
    });

    it('fallo parcial: el 2do falla y se informa por nombre; el resto continua', async () => {
        const assign = vi.fn(async (id: string) => {
            if (id === 'c2') throw new Error('rls');
        });
        const res = await runBulkAssign(T(3), 's1', assign);
        expect(assign).toHaveBeenCalledTimes(3);
        expect(res.succeeded).toBe(2);
        expect(res.failed).toEqual([{ id: 'c2', name: 'Cliente 2' }]);
        expect(res.aborted).toBe(false);
    });

    it('todos fallan: succeeded 0 y todos listados; nunca lanza', async () => {
        const assign = vi.fn().mockRejectedValue(new Error('boom'));
        const res = await runBulkAssign(T(2), 's1', assign);
        expect(res.succeeded).toBe(0);
        expect(res.failed.map((f) => f.name)).toEqual(['Cliente 1', 'Cliente 2']);
    });

    it('abortar detiene antes del siguiente cliente y lo marca', async () => {
        const assign = vi.fn().mockResolvedValue(undefined);
        let calls = 0;
        const isAborted = () => calls++ >= 2; // permite 2 iteraciones
        const res = await runBulkAssign(T(5), 's1', assign, { isAborted });
        expect(assign).toHaveBeenCalledTimes(2);
        expect(res).toEqual({ succeeded: 2, failed: [], aborted: true });
    });

    it('abortado desde el inicio: no llama a nada', async () => {
        const assign = vi.fn();
        const res = await runBulkAssign(T(3), 's1', assign, { isAborted: () => true });
        expect(assign).not.toHaveBeenCalled();
        expect(res).toEqual({ succeeded: 0, failed: [], aborted: true });
    });

    it('onProgress se llama tras cada cliente (ok o fallo) con el acumulado', async () => {
        const onProgress = vi.fn();
        const assign = vi.fn(async (id: string) => {
            if (id === 'c2') throw new Error('x');
        });
        await runBulkAssign(T(3), 's1', assign, { onProgress });
        expect(onProgress.mock.calls).toEqual([[1], [2], [3]]);
    });

    it('lista vacia: resultado vacio sin llamar a assign', async () => {
        const assign = vi.fn();
        const res = await runBulkAssign([], 's1', assign);
        expect(assign).not.toHaveBeenCalled();
        expect(res).toEqual({ succeeded: 0, failed: [], aborted: false });
    });

    it('es secuencial: nunca hay dos asignaciones en vuelo', async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        const assign = async () => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await Promise.resolve();
            inFlight--;
        };
        await runBulkAssign(T(4), 's1', assign);
        expect(maxInFlight).toBe(1);
    });

    it('un onProgress que lanza no rompe el runner (nunca lanza)', async () => {
        const assign = vi.fn().mockResolvedValue(undefined);
        const res = await runBulkAssign(T(2), 's1', assign, { onProgress: () => { throw new Error('ui'); } });
        expect(res.succeeded).toBe(2);
    });
});
