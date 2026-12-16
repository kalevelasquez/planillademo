import { useCallback, useEffect, useRef } from 'react';
import { reportService, type SellerReportItem } from '../../../../services/reportService';
import { periodWindow } from './homeTime';
import type { SalesPeriod } from './useSalesPanel';
import { useHomeQuery, type HomeQueryResult } from './useHomeQuery';

export interface HomeSellersData {
    /** Periodo al que pertenecen estas filas (el panel lo compara con el seleccionado). */
    days: SalesPeriod;
    rows: SellerReportItem[];
}

interface UseHomeSellersParams {
    tenantId: string;
    days: SalesPeriod;
    now: Date;
    enabled: boolean;
    tick: number;
}

/**
 * Panel "Ventas por vendedor": `get_home_sellers` sobre la ventana actual del periodo (la misma de Ventas). El alcance
 * (admin/supervisor ven todos; el resto solo a si mismo) lo decide la RPC. Mismo patron de `now` por ref que `useSalesPanel`.
 */
export function useHomeSellers({ tenantId, days, now, enabled, tick }: UseHomeSellersParams): HomeQueryResult<HomeSellersData> {
    const nowRef = useRef(now);
    useEffect(() => { nowRef.current = now; }, [now]);
    const fetcher = useCallback(async (): Promise<HomeSellersData> => {
        const range = periodWindow(nowRef.current, days).current;
        const rows = await reportService.getHomeSellers(tenantId, range);
        return { days, rows };
    }, [tenantId, days]);

    return useHomeQuery(fetcher, { enabled, tick });
}
