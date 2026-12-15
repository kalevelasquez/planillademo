import { useCallback, useMemo } from 'react';
import { orderService } from '../../../../services/orderService';
import { productService } from '../../../../services/productService';
import { ORDER_STATUS } from '../../../../config/constants';
import { relativeDays } from './homeTime';
import { useHomeQuery, type HomeQueryResult } from './useHomeQuery';
import type { HomeAccess } from './useHomeAccess';

/** Nombres de lotes que acompanan al conteo de "Stock bajo". */
const LOW_STOCK_NAME_LIMIT = 2;

export type AttentionSource = 'pending' | 'approved' | 'lowStock';

/** Origen del pedido Pending mas antiguo: tienda (origin web + channel tienda), WhatsApp (channel whatsapp) o interno. */
export type PendingSource = 'store' | 'whatsapp' | 'internal';

/** Cada tarjeta es `null` cuando el usuario no tiene permiso para verla (no se consulta) o su fuente fallo (ver `failed`). */
export interface AttentionData {
    /** `ageDays` = dias calendario SV del Pending mas antiguo (0 = hoy); `null` si no hay pendientes. */
    pending: { count: number; ageDays: number | null; source: PendingSource } | null;
    approved: number | null;
    lowStock: { count: number; names: string[] } | null;
}

export interface AttentionState {
    /**
     * `null` mientras alguna fuente habilitada carga por primera vez, o si TODAS las fuentes habilitadas fallaron
     * sin datos (error de bloque). Si fallan solo algunas, `data` trae las que cargaron (aislamiento por fuente).
     */
    data: AttentionData | null;
    isLoading: boolean;
    /** Solo con error de bloque (todas las fuentes habilitadas fallaron sin datos); si no, `null`. */
    error: unknown;
    /** Fuentes habilitadas que fallaron sin datos previos (en orden fijo). */
    failed: AttentionSource[];
    /** Reintenta una fuente (`retry('pending')`) o todas las fallidas (`retry()`). */
    retry: (source?: AttentionSource) => void;
    /** Ultimo refresh exitoso mas reciente entre las fuentes (null hasta el primero). */
    updatedAt: Date | null;
}

interface UseAttentionParams {
    tenantId: string;
    access: HomeAccess;
    /** Instante de referencia para la edad del pedido mas antiguo. */
    now: Date;
    /** Tick del reloj del Inicio: cada cambio refetchea. */
    tick: number;
}

const latest = (dates: Array<Date | null>): Date | null =>
    dates.reduce<Date | null>((acc, d) => (d && (!acc || d > acc) ? d : acc), null);

/** WhatsApp se decide por `channel` (los pedidos web de WhatsApp tambien tienen origin 'web'); luego origin. */
const pendingSource = (oldest: { origin: string | null; channel: string | null } | null): PendingSource => {
    if (oldest?.channel === 'whatsapp') return 'whatsapp';
    return oldest?.origin === 'web' ? 'store' : 'internal';
};

/**
 * Tarjetas de "Requiere atencion". Tres consultas independientes (una por tarjeta, cada una solo si el usuario
 * tiene permiso): Por aprobar (Pending + el mas antiguo), Por preparar (Approved) y Stock bajo.
 */
export function useAttention({ tenantId, access, now, tick }: UseAttentionParams): AttentionState {
    const fetchPending = useCallback(() => orderService.getPendingSummary(tenantId), [tenantId]);
    const fetchApproved = useCallback(() => orderService.countByStatus(tenantId, ORDER_STATUS.APPROVED), [tenantId]);
    const fetchLowStock = useCallback(() => productService.getLowStockSummary(LOW_STOCK_NAME_LIMIT), []);

    const pending = useHomeQuery(fetchPending, { enabled: access.approveOrders, tick });
    const approved = useHomeQuery(fetchApproved, { enabled: access.dispatch, tick });
    const lowStock = useHomeQuery(fetchLowStock, { enabled: access.inventory, tick });

    const sources: Array<{ key: AttentionSource; enabled: boolean; q: HomeQueryResult<unknown> }> = [
        { key: 'pending', enabled: access.approveOrders, q: pending },
        { key: 'approved', enabled: access.dispatch, q: approved },
        { key: 'lowStock', enabled: access.inventory, q: lowStock },
    ];
    const enabledSources = sources.filter(x => x.enabled);
    const queries = enabledSources.map(x => x.q);

    // Skeleton de bloque mientras alguna fuente habilitada no se ha asentado (carga inicial o reintento en curso).
    const isLoading = queries.some(q => q.isLoading);
    const failedSources = enabledSources.filter(x => x.q.error !== null && x.q.data === null);
    const failed = failedSources.map(x => x.key);
    const allFailed = enabledSources.length > 0 && failedSources.length === enabledSources.length;
    const ready = !isLoading && !allFailed;

    const data = useMemo<AttentionData | null>(() => {
        if (!ready) return null;
        const summary = access.approveOrders ? pending.data : null;
        return {
            pending: summary && {
                count: summary.count,
                ageDays: summary.oldest ? relativeDays(summary.oldest.created_at, now) : null,
                source: pendingSource(summary.oldest),
            },
            approved: access.dispatch ? approved.data : null,
            lowStock: access.inventory ? lowStock.data : null,
        };
    }, [ready, access.approveOrders, access.dispatch, access.inventory, pending.data, approved.data, lowStock.data, now]);

    const retryPending = pending.retry;
    const retryApproved = approved.retry;
    const retryLowStock = lowStock.retry;
    const pendingFailed = failed.includes('pending');
    const approvedFailed = failed.includes('approved');
    const lowStockFailed = failed.includes('lowStock');
    const retry = useCallback((source?: AttentionSource) => {
        if (pendingFailed && (!source || source === 'pending')) retryPending();
        if (approvedFailed && (!source || source === 'approved')) retryApproved();
        if (lowStockFailed && (!source || source === 'lowStock')) retryLowStock();
    }, [pendingFailed, approvedFailed, lowStockFailed, retryPending, retryApproved, retryLowStock]);

    return {
        data,
        isLoading,
        error: allFailed ? failedSources[0].q.error : null,
        failed,
        retry,
        updatedAt: latest(queries.map(q => q.updatedAt)),
    };
}
