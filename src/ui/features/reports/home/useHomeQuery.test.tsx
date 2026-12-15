import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useHomeQuery } from './useHomeQuery';

const deferred = <T,>() => {
    let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};

describe('useHomeQuery', () => {
    it('carga: isLoading al inicio, luego data', async () => {
        const fetcher = vi.fn().mockResolvedValue({ n: 1 });
        const { result } = renderHook(() => useHomeQuery(fetcher));
        expect(result.current.isLoading).toBe(true);
        expect(result.current.data).toBeNull();
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.data).toEqual({ n: 1 });
        expect(result.current.error).toBeNull();
        expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('enabled=false -> no llama y no queda cargando', () => {
        const fetcher = vi.fn().mockResolvedValue(1);
        const { result } = renderHook(() => useHomeQuery(fetcher, { enabled: false }));
        expect(fetcher).not.toHaveBeenCalled();
        expect(result.current.isLoading).toBe(false);
        expect(result.current.data).toBeNull();
    });

    it('enabled pasa de false a true -> recien ahi llama', async () => {
        const fetcher = vi.fn().mockResolvedValue(7);
        const { result, rerender } = renderHook(({ enabled }) => useHomeQuery(fetcher, { enabled }), { initialProps: { enabled: false } });
        expect(fetcher).not.toHaveBeenCalled();
        rerender({ enabled: true });
        await waitFor(() => expect(result.current.data).toBe(7));
        expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('un cambio de tick refetchea y conserva los datos previos mientras carga (sin parpadeo)', async () => {
        const d2 = deferred<number>();
        const fetcher = vi.fn().mockResolvedValueOnce(1).mockReturnValueOnce(d2.promise);
        const { result, rerender } = renderHook(({ tick }) => useHomeQuery(fetcher, { tick }), { initialProps: { tick: 0 } });
        await waitFor(() => expect(result.current.data).toBe(1));
        rerender({ tick: 1 });
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(result.current.data).toBe(1);
        expect(result.current.isLoading).toBe(false);
        await act(async () => { d2.resolve(2); await d2.promise; });
        expect(result.current.data).toBe(2);
    });

    it('guarda de secuencia: una respuesta vieja no pisa a la nueva', async () => {
        const slow = deferred<string>();
        const fetcher = vi.fn().mockReturnValueOnce(slow.promise).mockResolvedValueOnce('nueva');
        const { result, rerender } = renderHook(({ tick }) => useHomeQuery(fetcher, { tick }), { initialProps: { tick: 0 } });
        rerender({ tick: 1 });
        await waitFor(() => expect(result.current.data).toBe('nueva'));
        await act(async () => { slow.resolve('vieja'); await slow.promise; });
        expect(result.current.data).toBe('nueva');
    });

    it('refetch fallido conserva los datos previos y expone el error', async () => {
        const boom = new Error('red');
        const fetcher = vi.fn().mockResolvedValueOnce('ok').mockRejectedValueOnce(boom);
        const { result, rerender } = renderHook(({ tick }) => useHomeQuery(fetcher, { tick }), { initialProps: { tick: 0 } });
        await waitFor(() => expect(result.current.data).toBe('ok'));
        rerender({ tick: 1 });
        await waitFor(() => expect(result.current.error).toBe(boom));
        expect(result.current.data).toBe('ok');
        expect(result.current.isLoading).toBe(false);
    });

    it('primer fallo: error sin data; retry() vuelve a pedir y limpia el error', async () => {
        const boom = new Error('x');
        const fetcher = vi.fn().mockRejectedValueOnce(boom).mockResolvedValueOnce('listo');
        const { result } = renderHook(() => useHomeQuery(fetcher));
        await waitFor(() => expect(result.current.error).toBe(boom));
        expect(result.current.data).toBeNull();
        expect(result.current.isLoading).toBe(false);
        await act(async () => { result.current.retry(); });
        await waitFor(() => expect(result.current.data).toBe('listo'));
        expect(result.current.error).toBeNull();
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('W2: retry() limpia el error al empezar, asi hay feedback de carga hasta que llega la respuesta', async () => {
        const boom = new Error('x');
        const d = deferred<string>();
        const fetcher = vi.fn().mockRejectedValueOnce(boom).mockReturnValueOnce(d.promise);
        const { result } = renderHook(() => useHomeQuery(fetcher));
        await waitFor(() => expect(result.current.error).toBe(boom));
        act(() => { result.current.retry(); });
        expect(result.current.error).toBeNull();
        expect(result.current.isLoading).toBe(true);
        await act(async () => { d.resolve('listo'); await d.promise; });
        expect(result.current.data).toBe('listo');
    });

    it('W2: al cambiar el fetcher (otro periodo) tras un fallo, el error se limpia y vuelve a cargando', async () => {
        const boom = new Error('x');
        const d = deferred<string>();
        const first = vi.fn().mockRejectedValue(boom);
        const second = vi.fn().mockReturnValue(d.promise);
        const { result, rerender } = renderHook(({ fetcher }) => useHomeQuery(fetcher), { initialProps: { fetcher: first as () => Promise<string> } });
        await waitFor(() => expect(result.current.error).toBe(boom));
        rerender({ fetcher: second });
        expect(result.current.error).toBeNull();
        expect(result.current.isLoading).toBe(true);
        await act(async () => { d.resolve('nuevo'); await d.promise; });
        expect(result.current.data).toBe('nuevo');
        expect(result.current.error).toBeNull();
    });

    it('W2: con datos previos, un refetch (tick) fallido deja el error; el siguiente tick lo limpia al empezar y conserva los datos', async () => {
        const boom = new Error('red');
        const d = deferred<string>();
        const fetcher = vi.fn().mockResolvedValueOnce('ok').mockRejectedValueOnce(boom).mockReturnValueOnce(d.promise);
        const { result, rerender } = renderHook(({ tick }) => useHomeQuery(fetcher, { tick }), { initialProps: { tick: 0 } });
        await waitFor(() => expect(result.current.data).toBe('ok'));
        rerender({ tick: 1 });
        await waitFor(() => expect(result.current.error).toBe(boom));
        rerender({ tick: 2 });
        expect(result.current.error).toBeNull();
        expect(result.current.data).toBe('ok');
        expect(result.current.isLoading).toBe(false);
        await act(async () => { d.resolve('nuevo'); await d.promise; });
        expect(result.current.data).toBe('nuevo');
    });

    it('retry con enabled=false no llama', async () => {
        const fetcher = vi.fn().mockResolvedValue(1);
        const { result } = renderHook(() => useHomeQuery(fetcher, { enabled: false }));
        await act(async () => { result.current.retry(); });
        expect(fetcher).not.toHaveBeenCalled();
    });

    describe('updatedAt (ultimo refresh EXITOSO)', () => {
        afterEach(() => { vi.useRealTimers(); });

        it('null antes de cargar; al resolver es el instante de ese exito', async () => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date('2026-12-14T15:00:00Z'));
            const fetcher = vi.fn().mockResolvedValue(1);
            const { result } = renderHook(() => useHomeQuery(fetcher));
            expect(result.current.updatedAt).toBeNull();
            await waitFor(() => expect(result.current.data).toBe(1));
            expect(result.current.updatedAt?.toISOString()).toBe('2026-12-14T15:00:00.000Z');
        });

        it('un refetch exitoso lo avanza; uno fallido lo conserva', async () => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date('2026-12-14T15:00:00Z'));
            const fetcher = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockRejectedValueOnce(new Error('x'));
            const { result, rerender } = renderHook(({ tick }) => useHomeQuery(fetcher, { tick }), { initialProps: { tick: 0 } });
            await waitFor(() => expect(result.current.data).toBe(1));

            vi.setSystemTime(new Date('2026-12-14T15:01:00Z'));
            rerender({ tick: 1 });
            await waitFor(() => expect(result.current.data).toBe(2));
            expect(result.current.updatedAt?.toISOString()).toBe('2026-12-14T15:01:00.000Z');

            vi.setSystemTime(new Date('2026-12-14T15:02:00Z'));
            rerender({ tick: 2 });
            await waitFor(() => expect(result.current.error).not.toBeNull());
            expect(result.current.data).toBe(2);
            expect(result.current.updatedAt?.toISOString()).toBe('2026-12-14T15:01:00.000Z');
        });
    });

    it('al desmontar ignora la respuesta pendiente', async () => {
        const d = deferred<number>();
        const fetcher = vi.fn().mockReturnValue(d.promise);
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { unmount } = renderHook(() => useHomeQuery(fetcher));
        unmount();
        await act(async () => { d.resolve(1); await d.promise; });
        expect(err).not.toHaveBeenCalled();
        err.mockRestore();
    });
});
