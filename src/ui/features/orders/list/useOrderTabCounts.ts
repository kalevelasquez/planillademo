import { useCallback, useEffect, useState } from 'react';
import { orderService, type OrderTabCounts } from '../../../../services/orderService';

/** Conteos globales de los tabs (independientes de busqueda/filtros). Ante error conserva el ultimo valor. */
export function useOrderTabCounts(tenantId: string) {
    const [counts, setCounts] = useState<OrderTabCounts | null>(null);

    // `null` = fallo: el llamador no pisa el ultimo valor conocido.
    const load = useCallback(
        (): Promise<OrderTabCounts | null> => orderService.countTabCounts(tenantId).catch(() => null),
        [tenantId]
    );

    useEffect(() => {
        if (!tenantId) return;
        let cancelled = false;
        void load().then(next => {
            if (!cancelled && next) setCounts(next);
        });
        return () => { cancelled = true; };
    }, [tenantId, load]);

    const refresh = useCallback(async () => {
        if (!tenantId) return;
        const next = await load();
        if (next) setCounts(next);
    }, [tenantId, load]);

    return { counts, refresh };
}
