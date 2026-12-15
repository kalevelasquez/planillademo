import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const toast = vi.hoisted(() => vi.fn());
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: toast }) }));
// t() devuelve la clave: sin esto el resultado depende de si otro archivo inicializó i18n real (falla en la suite completa).
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { orderService, type OrderDTO } from '../../../services/orderService';
import { useDispatchSelectedOrder } from './useDispatchSelectedOrder';

const order = (id: string, status = 'Approved') => ({ id, status, order_number: `PED-${id}` }) as unknown as OrderDTO;

interface Args {
    pedido: string;
    boardOrders: OrderDTO[];
    boardReady?: boolean;
    boardStamp?: number;
}
const run = (initial: Args, removePedido = vi.fn()) => {
    const hook = renderHook(
        (a: Args) => useDispatchSelectedOrder({
            tenantId: 't1', pedido: a.pedido, boardOrders: a.boardOrders,
            boardReady: a.boardReady ?? true, boardStamp: a.boardStamp ?? 1, removePedido,
        }),
        { initialProps: initial }
    );
    return { ...hook, removePedido };
};

describe('useDispatchSelectedOrder', () => {
    beforeEach(() => toast.mockClear());
    afterEach(() => vi.restoreAllMocks());

    it('sin pedido: order null y no consulta', () => {
        const spy = vi.spyOn(orderService, 'getDispatchOrder');
        const { result } = run({ pedido: '', boardOrders: [order('a')] });
        expect(result.current.order).toBeNull();
        expect(spy).not.toHaveBeenCalled();
    });

    it('pedido presente en las columnas: lo usa, sin red', () => {
        const spy = vi.spyOn(orderService, 'getDispatchOrder');
        const { result } = run({ pedido: 'b', boardOrders: [order('a'), order('b', 'In Preparation')] });
        expect(result.current.order).toMatchObject({ id: 'b', status: 'In Preparation' });
        expect(spy).not.toHaveBeenCalled();
    });

    it('espera a que el tablero cargue antes de ir a la red', () => {
        const spy = vi.spyOn(orderService, 'getDispatchOrder');
        const { result } = run({ pedido: 'z', boardOrders: [], boardReady: false });
        expect(spy).not.toHaveBeenCalled();
        expect(result.current.order).toBeNull();
    });

    it('deep link fuera de las columnas: getDispatchOrder(id, tenant) y lo devuelve', async () => {
        const spy = vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(order('z', 'In Preparation'));
        const { result } = run({ pedido: 'z', boardOrders: [order('a')] });

        expect(result.current.isLoading).toBe(true);
        await waitFor(() => expect(result.current.order).toMatchObject({ id: 'z' }));
        expect(spy).toHaveBeenCalledWith('z', 't1');
        expect(result.current.isLoading).toBe(false);
    });

    it('pedido Cancelled traido por la red se devuelve (el contenedor lo muestra solo lectura)', async () => {
        vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(order('c', 'Cancelled'));
        const { result } = run({ pedido: 'c', boardOrders: [] });
        await waitFor(() => expect(result.current.order?.status).toBe('Cancelled'));
        expect(toast).not.toHaveBeenCalled();
    });

    it('pedido desconocido: toast dispatch.panel.notFound + removePedido, order null', async () => {
        vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(null);
        const { result, removePedido } = run({ pedido: 'nope', boardOrders: [order('a')] });

        await waitFor(() => expect(removePedido).toHaveBeenCalledTimes(1));
        expect(toast).toHaveBeenCalledTimes(1);
        expect(toast.mock.calls[0][0]).toContain('notFound');
        expect(toast.mock.calls[0][1]).toBe('info');
        expect(result.current.order).toBeNull();
    });

    it.each(['Draft', 'Pending'])(
        'deep link a un pedido %s (el servicio lo excluye -> null): sin panel, toast info y pedido quitado',
        async () => {
            vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(null);
            const { result, removePedido } = run({ pedido: 'x', boardOrders: [order('a')] });
            await waitFor(() => expect(removePedido).toHaveBeenCalledTimes(1));
            expect(result.current.order).toBeNull();
            expect(toast).toHaveBeenCalledWith('dispatch.panel.notFound', 'info');
        }
    );

    it('error de red tambien cae en "no encontrado" (toast + quitar pedido)', async () => {
        vi.spyOn(orderService, 'getDispatchOrder').mockRejectedValue(new Error('x'));
        const { removePedido } = run({ pedido: 'nope', boardOrders: [] });
        await waitFor(() => expect(removePedido).toHaveBeenCalledTimes(1));
        expect(toast).toHaveBeenCalledTimes(1);
    });

    it('si el tablero se refresca (boardStamp) y el pedido sigue fuera, se vuelve a pedir fresco', async () => {
        const spy = vi.spyOn(orderService, 'getDispatchOrder')
            .mockResolvedValueOnce(order('z', 'Approved'))
            .mockResolvedValueOnce(order('z', 'In Preparation'));
        const { result, rerender } = run({ pedido: 'z', boardOrders: [], boardStamp: 1 });
        await waitFor(() => expect(result.current.order?.status).toBe('Approved'));

        rerender({ pedido: 'z', boardOrders: [], boardStamp: 2 });
        await waitFor(() => expect(result.current.order?.status).toBe('In Preparation'));
        expect(spy).toHaveBeenCalledTimes(2);
    });

    it('S5: mientras el tablero recarga (boardReady=false) se conserva el ultimo pedido del MISMO id (sin parpadeo)', () => {
        const spy = vi.spyOn(orderService, 'getDispatchOrder');
        const { result, rerender } = run({ pedido: 'b', boardOrders: [order('a'), order('b', 'In Preparation')] });
        expect(result.current.order).toMatchObject({ id: 'b' });

        rerender({ pedido: 'b', boardOrders: [], boardReady: false });
        expect(result.current.order).toMatchObject({ id: 'b', status: 'In Preparation' });
        expect(spy).not.toHaveBeenCalled();
    });

    it('S5: otro pedido (distinto id) NO hereda el conservado mientras el tablero recarga', () => {
        const { result, rerender } = run({ pedido: 'b', boardOrders: [order('b')] });
        expect(result.current.order).toMatchObject({ id: 'b' });
        rerender({ pedido: 'z', boardOrders: [], boardReady: false });
        expect(result.current.order).toBeNull();
    });

    it('S5: cerrar el panel (pedido vacio) no conserva nada', () => {
        const { result, rerender } = run({ pedido: 'b', boardOrders: [order('b')] });
        rerender({ pedido: '', boardOrders: [], boardReady: false });
        expect(result.current.order).toBeNull();
    });

    it('cambiar de pedido descarta la respuesta del anterior', async () => {
        let resolveA!: (o: OrderDTO | null) => void;
        vi.spyOn(orderService, 'getDispatchOrder')
            .mockImplementationOnce(() => new Promise(res => { resolveA = res; }))
            .mockResolvedValueOnce(order('B'));
        const { result, rerender } = run({ pedido: 'A', boardOrders: [] });
        rerender({ pedido: 'B', boardOrders: [] });
        await waitFor(() => expect(result.current.order?.id).toBe('B'));

        resolveA(order('A'));
        await new Promise(r => setTimeout(r, 0));
        expect(result.current.order?.id).toBe('B');
    });
});
