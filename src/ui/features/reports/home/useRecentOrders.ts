import { useCallback } from 'react';
import { orderService, type RecentOrderRow } from '../../../../services/orderService';
import { useHomeQuery, type HomeQueryResult } from './useHomeQuery';

/** Cuantos pedidos lista "Ultimos pedidos". */
export const RECENT_ORDERS_LIMIT = 5;

/** "Ultimos pedidos": los mas recientes sin Draft (solo con `pedidos.can_view`; RLS acota al vendedor). */
export function useRecentOrders({ tenantId, enabled, tick }: { tenantId: string; enabled: boolean; tick: number }): HomeQueryResult<RecentOrderRow[]> {
    const fetcher = useCallback(() => orderService.getRecentOrders(tenantId, RECENT_ORDERS_LIMIT), [tenantId]);
    return useHomeQuery(fetcher, { enabled, tick });
}
