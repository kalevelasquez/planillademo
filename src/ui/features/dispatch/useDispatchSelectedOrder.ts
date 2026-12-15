import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../../context/ToastContext';
import { orderService, type OrderDTO } from '../../../services/orderService';

export interface UseDispatchSelectedOrderArgs {
    tenantId: string;
    /** Id del pedido abierto (`?pedido=`); '' = panel cerrado. */
    pedido: string;
    /** Pedidos cargados en las 3 columnas. */
    boardOrders: OrderDTO[];
    /** El tablero ya cargo (no ir a la red antes de saber si el pedido esta en las columnas). */
    boardReady: boolean;
    /** Cambia con cada snapshot del tablero: un pedido traido por separado se vuelve a pedir fresco. */
    boardStamp: number;
    /** Quita `pedido` de la URL (replace). */
    removePedido: () => void;
}

/**
 * Pedido del panel: si esta en las columnas, se usa (apertura instantanea, sin red); si no (deep link
 * mas alla de las primeras 10, o salio del tablero como Cancelled), `getDispatchOrder`; si no existe o no
 * hay acceso, toast + quitar `pedido`. Los setState ocurren en callbacks de promesa, no en el efecto.
 */
export function useDispatchSelectedOrder({
    tenantId, pedido, boardOrders, boardReady, boardStamp, removePedido,
}: UseDispatchSelectedOrderArgs) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const [fetched, setFetched] = useState<{ key: string; order: OrderDTO | null } | null>(null);

    // Handlers estables para el efecto sin ponerlos en sus deps (no re-disparan la consulta).
    const onNotFoundRef = useRef<() => void>(() => {});
    useEffect(() => {
        onNotFoundRef.current = () => {
            showToast(t('dispatch.panel.notFound'), 'info');
            removePedido();
        };
    }, [showToast, t, removePedido]);

    const fromBoard = pedido ? boardOrders.find(o => o.id === pedido) ?? null : null;
    const foundInBoard = fromBoard !== null;
    const fetchKey = `${pedido}|${boardStamp}`;

    useEffect(() => {
        if (!pedido || !tenantId || !boardReady || foundInBoard) return;
        let cancelled = false;
        orderService.getDispatchOrder(pedido, tenantId)
            .catch(() => null)
            .then(order => {
                if (cancelled) return;
                setFetched({ key: fetchKey, order });
                if (!order) onNotFoundRef.current();
            });
        return () => { cancelled = true; };
    }, [pedido, tenantId, boardReady, foundInBoard, fetchKey]);

    // Se conserva el ultimo pedido traido del MISMO id mientras llega la version fresca (sin parpadeo).
    const fetchedForPedido = fetched && fetched.key.startsWith(`${pedido}|`) ? fetched : null;
    const current = fromBoard ?? (pedido ? fetchedForPedido?.order ?? null : null);

    // S5: el ultimo pedido visto se recuerda (patron "ajustar estado durante el render", como useDispatchBoard)
    // para no cerrar/reabrir el panel mientras el tablero recarga por un cambio de filtro.
    const [lastShown, setLastShown] = useState<OrderDTO | null>(null);
    if (current && lastShown !== current) setLastShown(current);
    const order = current ?? (pedido && !boardReady && lastShown?.id === pedido ? lastShown : null);

    return {
        order,
        isLoading: !!pedido && !foundInBoard && (!boardReady || !fetchedForPedido),
    };
}
