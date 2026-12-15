import { useCallback, useEffect, useRef } from 'react';
import { reportService, type SalesTrendPoint } from '../../../../services/reportService';
import { orderService } from '../../../../services/orderService';
import { periodWindow } from './homeTime';
import { periodSummary, type PeriodSummary } from './periodSummary';
import { useHomeQuery, type HomeQueryResult } from './useHomeQuery';

export type SalesPeriod = 7 | 30 | 90;

export const SALES_PERIODS: readonly SalesPeriod[] = [7, 30, 90];

export interface SalesPanelData {
    /** Periodo al que pertenecen TODOS estos datos (el panel lo compara con el seleccionado). */
    days: SalesPeriod;
    points: SalesTrendPoint[];
    summary: PeriodSummary;
    today: { total: number; orders: number };
    currentOrders: number;
    previousOrders: number;
}

interface UseSalesPanelParams {
    tenantId: string;
    userId: string;
    roles: string[];
    days: SalesPeriod;
    now: Date;
    enabled: boolean;
    tick: number;
}

/**
 * Panel de Ventas: serie `get_sales_trend(N)` (totales y delta), "Hoy" (RPC de metricas con limites de dia SV)
 * y conteo de pedidos-venta de la ventana actual y la anterior. El resultado lleva `days`: mientras llega el
 * periodo nuevo `data` sigue siendo el del anterior (y trae su `days`), asi la UI nunca mezcla etiquetas y valores.
 */
export function useSalesPanel({ tenantId, userId, roles, days, now, enabled, tick }: UseSalesPanelParams): HomeQueryResult<SalesPanelData> {
    // `roles` llega como array nuevo en cada render: se estabiliza por valor para no refetchear sin parar.
    const rolesKey = roles.join('|');
    // `now` NO es dependencia del fetcher: el refetch lo dispara solo (days, tick) y la ventana se deriva con el
    // `now` vigente al llamar. Este efecto se declara antes que el de `useHomeQuery`, asi el ref ya esta al dia.
    const nowRef = useRef(now);
    useEffect(() => { nowRef.current = now; }, [now]);
    const fetcher = useCallback(async (): Promise<SalesPanelData> => {
        const roleList = rolesKey ? rolesKey.split('|') : [];
        const now = nowRef.current;
        const window = periodWindow(now, days);
        const [points, today, currentOrders, previousOrders] = await Promise.all([
            reportService.getSalesTrend(tenantId, userId, roleList, days),
            reportService.getTodaySales(tenantId, userId, roleList, now),
            orderService.countSalesOrders(tenantId, window.current.start, window.current.end),
            orderService.countSalesOrders(tenantId, window.previous.start, window.previous.end),
        ]);
        return { days, points, summary: periodSummary(points), today, currentOrders, previousOrders };
    }, [tenantId, userId, rolesKey, days]);

    return useHomeQuery(fetcher, { enabled, tick });
}
