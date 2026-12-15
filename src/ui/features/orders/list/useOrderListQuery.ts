import { useCallback, useEffect, useRef, useState } from 'react';
import { orderService, type OrderDTO, type OrderFilters } from '../../../../services/orderService';
import {
    DEFAULT_ORDER_LIST_PARAMS, ORDER_PAGE_SIZE, tabToQuery, type OrderListParams, type OrderTab,
} from './orderListParams';

interface QueryResult {
    key: string;
    data: OrderDTO[];
    count: number;
    fetchedAt: Date | null;
    error: unknown;
}

export interface UseOrderListQueryArgs {
    tenantId: string;
    tab: OrderTab;
    params: OrderListParams;
    enabled?: boolean;
}

export const buildOrderFilters = (tab: OrderTab, p: OrderListParams): OrderFilters => {
    const { status, ascending, withItems } = tabToQuery(tab);
    return {
        status,
        dateFrom: p.desde || undefined,
        dateTo: p.hasta || undefined,
        customerId: p.customerId || undefined,
        channel: p.canal === 'todos' ? undefined : p.canal,
        sellerId: p.vendedor || undefined,
        ascending,
        withItems,
    };
};

/**
 * Lista paginada de pedidos para el tab/params actuales. Una guarda de secuencia descarta
 * respuestas viejas; `fetchedAt` viaja con la respuesta (base de "Esperando", sin Date.now() en render).
 * El estado de carga se deriva (resultado.key !== queryKey): no hay setState sincrono en efectos
 * (el setState ocurre en el callback de la promesa).
 */
export function useOrderListQuery({ tenantId, tab, params, enabled = true }: UseOrderListQueryArgs) {
    const [result, setResult] = useState<QueryResult | null>(null);
    const seqRef = useRef(0);

    // Primitivos (no el objeto `params`): identidad estable aunque el llamador cree uno nuevo por render.
    const { page, q, canal, desde, hasta, vendedor, customerId } = params;
    const queryKey = JSON.stringify([tenantId, tab, q, canal, desde, hasta, vendedor, page, customerId]);

    const fetchResult = useCallback(async (): Promise<QueryResult> => {
        try {
            const { data, count } = await orderService.getOrders(
                tenantId, page, q,
                buildOrderFilters(tab, { ...DEFAULT_ORDER_LIST_PARAMS, canal, desde, hasta, vendedor, customerId }),
                ORDER_PAGE_SIZE
            );
            return { key: queryKey, data, count, fetchedAt: new Date(), error: null };
        } catch (error) {
            return { key: queryKey, data: [], count: 0, fetchedAt: null, error };
        }
    }, [tenantId, tab, page, q, canal, desde, hasta, vendedor, customerId, queryKey]);

    useEffect(() => {
        if (!enabled || !tenantId) return;
        const seq = ++seqRef.current;
        void fetchResult().then(next => {
            if (seq === seqRef.current) setResult(next);
        });
    }, [enabled, tenantId, fetchResult]);

    const refetch = useCallback(async () => {
        if (!enabled || !tenantId) return;
        const seq = ++seqRef.current;
        const next = await fetchResult();
        if (seq === seqRef.current) setResult(next);
    }, [enabled, tenantId, fetchResult]);

    const current = result && result.key === queryKey ? result : null;
    return {
        data: current?.data ?? [],
        count: current?.count ?? 0,
        fetchedAt: current?.fetchedAt ?? null,
        error: current?.error ?? null,
        isLoading: enabled && !!tenantId && current === null,
        queryKey,
        refetch,
    };
}
