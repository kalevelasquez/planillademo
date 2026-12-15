import { describe, it, expect, vi } from 'vitest';
import { fetchAllInChunks } from './supabaseChunks';

const rows = (n: number, offset = 0) => Array.from({ length: n }, (_, i) => ({ id: offset + i }));

/** Fuente simulada de `total` filas que respeta `range(from, to)` inclusivo como PostgREST. */
const sourceOf = (total: number) => vi.fn(async (from: number, to: number) => {
    const end = Math.min(to + 1, total);
    return { data: from >= total ? [] : rows(end - from, from), error: null };
});

describe('fetchAllInChunks (tope de 1000 filas de PostgREST)', () => {
    it('0 filas: una sola llamada y resultado vacio', async () => {
        const build = sourceOf(0);
        const result = await fetchAllInChunks(build);
        expect(build).toHaveBeenCalledTimes(1);
        expect(build).toHaveBeenCalledWith(0, 999);
        expect(result).toEqual([]);
    });

    it('1 fila: una llamada y esa fila', async () => {
        const build = sourceOf(1);
        const result = await fetchAllInChunks(build);
        expect(build).toHaveBeenCalledTimes(1);
        expect(result).toEqual([{ id: 0 }]);
    });

    it('exactamente 1000 filas: pide una segunda pagina (vacia) para confirmar el fin', async () => {
        const build = sourceOf(1000);
        const result = await fetchAllInChunks(build);
        expect(build.mock.calls).toEqual([[0, 999], [1000, 1999]]);
        expect(result).toHaveLength(1000);
    });

    it('2001 filas: tres paginas 0-999, 1000-1999, 2000-2999 y todas las filas en orden', async () => {
        const build = sourceOf(2001);
        const result = await fetchAllInChunks(build);
        expect(build.mock.calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
        expect(result).toHaveLength(2001);
        expect(result[0]).toEqual({ id: 0 });
        expect(result[1000]).toEqual({ id: 1000 });
        expect(result[2000]).toEqual({ id: 2000 });
    });

    it('un error en cualquier pagina se propaga y corta el ciclo', async () => {
        const boom = { message: 'permission denied' };
        const build = vi.fn(async (from: number) => (from === 0
            ? { data: rows(1000), error: null }
            : { data: null, error: boom }));
        await expect(fetchAllInChunks(build)).rejects.toBe(boom);
        expect(build).toHaveBeenCalledTimes(2);
    });

    it('data null sin error se trata como pagina vacia', async () => {
        const build = vi.fn(async () => ({ data: null, error: null }));
        expect(await fetchAllInChunks(build)).toEqual([]);
    });
});
