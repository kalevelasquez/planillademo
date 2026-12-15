import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { orderService, type DispatchColumnResult } from '../../../services/orderService';
import { useDispatchBoard } from './useDispatchBoard';
import { DEFAULT_DISPATCH_PARAMS, type DispatchParams } from './dispatchParams';

const col = (ids: string[], count = ids.length, error: unknown = null): DispatchColumnResult => ({
    data: ids.map(id => ({ id })) as unknown as DispatchColumnResult['data'], count, error,
});
const ALL = () => ({
    'por-preparar': col(['a1', 'a2'], 25),
    'en-preparacion': col(['p1'], 1),
    entregados: col(['d1'], 1),
});

type Args = { tenantId: string; params: DispatchParams; enabled?: boolean };
const render = (initial: Args) => renderHook((props: Args) => useDispatchBoard(props), { initialProps: initial });
const BASE: Args = { tenantId: 't1', params: DEFAULT_DISPATCH_PARAMS };

const spyService = () => vi.spyOn(orderService, 'getDispatchColumns');
const columnsOfCall = (spy: ReturnType<typeof spyService>, n: number) =>
    (spy.mock.calls[n][2] as Array<{ column: string; limit: number }>).map(c => [c.column, c.limit]);

describe('useDispatchBoard', () => {
    afterEach(() => vi.restoreAllMocks());

    it('carga las 3 columnas con limite 10 y expone datos + total real', async () => {
        const spy = spyService().mockResolvedValue(ALL());
        const { result } = render({ ...BASE, params: { ...DEFAULT_DISPATCH_PARAMS, q: 'Maria' } });

        expect(result.current.isLoading).toBe(true);
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0][0]).toBe('t1');
        expect(spy.mock.calls[0][1]).toBe('Maria');
        expect(columnsOfCall(spy, 0)).toEqual([['por-preparar', 10], ['en-preparacion', 10], ['entregados', 10]]);
        expect(result.current.columns['por-preparar'].data.map(o => o.id)).toEqual(['a1', 'a2']);
        expect(result.current.columns['por-preparar'].count).toBe(25);
        expect(result.current.fetchedAt).toBeInstanceOf(Date);
    });

    it('sin tenant o deshabilitado: no consulta y queda en loading=false', () => {
        const spy = spyService().mockResolvedValue(ALL());
        const { result } = render({ ...BASE, tenantId: '' });
        render({ ...BASE, enabled: false });
        expect(spy).not.toHaveBeenCalled();
        expect(result.current.isLoading).toBe(false);
    });

    it('loadMore(col) consulta SOLO esa columna con limite +10 y deja las otras intactas', async () => {
        const spy = spyService().mockResolvedValueOnce(ALL());
        const { result } = render(BASE);
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        spy.mockResolvedValueOnce({ 'por-preparar': col(['a1', 'a2', 'a3'], 25) } as never);
        act(() => result.current.loadMore('por-preparar'));
        expect(result.current.loadingColumns['por-preparar']).toBe(true);

        await waitFor(() => expect(result.current.columns['por-preparar'].data).toHaveLength(3));
        expect(columnsOfCall(spy, 1)).toEqual([['por-preparar', 20]]);
        expect(result.current.columns['en-preparacion'].data.map(o => o.id)).toEqual(['p1']);
        expect(result.current.columns.entregados.data.map(o => o.id)).toEqual(['d1']);
        expect(result.current.loadingColumns['por-preparar']).toBe(false);
        expect(result.current.limits['por-preparar']).toBe(20);
    });

    it('refetch usa los limites actuales (range 0..limit-1) y refresca las 3 columnas', async () => {
        const spy = spyService().mockResolvedValueOnce(ALL());
        const { result } = render(BASE);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        spy.mockResolvedValueOnce({ 'por-preparar': col(['a1', 'a2', 'a3'], 25) } as never);
        act(() => result.current.loadMore('por-preparar'));
        await waitFor(() => expect(result.current.limits['por-preparar']).toBe(20));
        await waitFor(() => expect(result.current.loadingColumns['por-preparar']).toBe(false));

        spy.mockResolvedValueOnce(ALL());
        await act(async () => { await result.current.refetch(); });

        expect(columnsOfCall(spy, 2)).toEqual([['por-preparar', 20], ['en-preparacion', 10], ['entregados', 10]]);
        expect(result.current.columns['por-preparar'].data).toHaveLength(2);
    });

    it('cambiar un filtro reinicia los limites (derivado) y recarga las 3 columnas', async () => {
        const spy = spyService().mockResolvedValueOnce(ALL());
        const { result, rerender } = render(BASE);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        spy.mockResolvedValueOnce({ 'por-preparar': col(['a1', 'a2', 'a3'], 25) } as never);
        act(() => result.current.loadMore('por-preparar'));
        await waitFor(() => expect(result.current.limits['por-preparar']).toBe(20));

        spy.mockResolvedValue(ALL());
        rerender({ ...BASE, params: { ...DEFAULT_DISPATCH_PARAMS, despachador: 'none' } });

        // Reset derivado: en el mismo render el limite ya es 10, sin esperar al efecto.
        expect(result.current.limits['por-preparar']).toBe(10);
        expect(result.current.isLoading).toBe(true);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(columnsOfCall(spy, spy.mock.calls.length - 1)).toEqual([
            ['por-preparar', 10], ['en-preparacion', 10], ['entregados', 10],
        ]);
    });

    it('A -> B -> A: los limites vuelven a 10 (UI, refetch y loadMore coherentes)', async () => {
        const A = { ...DEFAULT_DISPATCH_PARAMS, despachador: 'none' };
        const B = { ...DEFAULT_DISPATCH_PARAMS, despachador: 'u2' };
        const spy = spyService().mockResolvedValueOnce(ALL());
        const { result, rerender } = render({ ...BASE, params: A });
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        spy.mockResolvedValueOnce({ 'por-preparar': col(['a1', 'a2', 'a3'], 25) } as never);
        act(() => result.current.loadMore('por-preparar'));
        await waitFor(() => expect(result.current.limits['por-preparar']).toBe(20));
        await waitFor(() => expect(result.current.loadingColumns['por-preparar']).toBe(false));

        spy.mockResolvedValue(ALL());
        rerender({ ...BASE, params: B });
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        rerender({ ...BASE, params: A });
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        // La carga inicial de A uso 10 por columna: el limite expuesto debe coincidir.
        expect(columnsOfCall(spy, spy.mock.calls.length - 1)).toEqual([
            ['por-preparar', 10], ['en-preparacion', 10], ['entregados', 10],
        ]);
        expect(result.current.limits['por-preparar']).toBe(10);

        spy.mockClear();
        spy.mockResolvedValueOnce({ 'por-preparar': col(['a1', 'a2'], 25) } as never);
        act(() => result.current.loadMore('por-preparar'));
        await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
        expect(columnsOfCall(spy, 0)).toEqual([['por-preparar', 20]]);
    });

    it('cambiar solo pedido/tab (no son filtros) NO vuelve a consultar', async () => {
        const spy = spyService().mockResolvedValue(ALL());
        const { result, rerender } = render(BASE);
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        rerender({ ...BASE, params: { ...DEFAULT_DISPATCH_PARAMS, pedido: 'o9', tab: 'entregados' } });
        expect(spy).toHaveBeenCalledTimes(1);
        expect(result.current.isLoading).toBe(false);
    });

    it('guarda de secuencia: una respuesta vieja que llega tarde se descarta', async () => {
        let resolveFirst!: (v: ReturnType<typeof ALL>) => void;
        const spy = spyService()
            .mockImplementationOnce(() => new Promise(res => { resolveFirst = res as typeof resolveFirst; }))
            .mockResolvedValueOnce({ ...ALL(), 'por-preparar': col(['NUEVO'], 1) });
        const { result, rerender } = render(BASE);

        rerender({ ...BASE, params: { ...DEFAULT_DISPATCH_PARAMS, q: 'x' } });
        await waitFor(() => expect(result.current.columns['por-preparar'].data.map(o => o.id)).toEqual(['NUEVO']));

        await act(async () => { resolveFirst({ ...ALL(), 'por-preparar': col(['VIEJO'], 1) }); });
        expect(result.current.columns['por-preparar'].data.map(o => o.id)).toEqual(['NUEVO']);
        expect(spy).toHaveBeenCalledTimes(2);
    });

    it('error aislado por columna + retry solo de esa columna', async () => {
        const boom = new Error('boom');
        const spy = spyService().mockResolvedValueOnce({ ...ALL(), 'en-preparacion': col([], 0, boom) });
        const { result } = render(BASE);
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        expect(result.current.columns['en-preparacion'].error).toBe(boom);
        expect(result.current.columns['por-preparar'].error).toBeNull();
        expect(result.current.columns['por-preparar'].data).toHaveLength(2);

        spy.mockResolvedValueOnce({ 'en-preparacion': col(['p1', 'p2'], 2) } as never);
        await act(async () => { await result.current.retry('en-preparacion'); });

        expect(columnsOfCall(spy, 1)).toEqual([['en-preparacion', 10]]);
        expect(result.current.columns['en-preparacion']).toEqual(col(['p1', 'p2'], 2));
        expect(result.current.columns['por-preparar'].data).toHaveLength(2);
    });
});
