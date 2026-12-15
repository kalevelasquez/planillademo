import { WebOrderError, toWebOrderError } from '../../../../services/orderService';

export interface WebOrderRef {
    id: string;
    orderNumber: string;
}

export interface BulkApproveOrder {
    id: string;
    order_number: string;
    created_at: string;
    origin?: string | null;
}

export interface BulkApproveFailure {
    ref: WebOrderRef;
    error: WebOrderError;
    /** true = pedido interno legacy: nunca se llamo al RPC. */
    notApprovable: boolean;
}

export interface BulkApproveResult {
    approved: WebOrderRef[];
    failed: BulkApproveFailure[];
    aborted: boolean;
}

export interface BulkApproveOptions {
    signal?: AbortSignal;
    onProgress?: (progress: { done: number; total: number }) => void;
}

const toError = (e: unknown): WebOrderError => {
    if (e instanceof WebOrderError) return e;
    if (e && typeof e === 'object' && 'code' in e) return toWebOrderError(e as { code?: string | null; message?: string | null });
    return new WebOrderError('generic', 'orders.web.errors.generic');
};

/**
 * Aprueba en serie, mas antiguo primero (consumo de stock determinista). Un fallo no detiene
 * el resto; se puede abortar entre pedidos. Los internos legacy se reportan sin llamar al RPC.
 */
export const runBulkApprove = async (
    orders: BulkApproveOrder[],
    approve: (orderId: string) => Promise<unknown>,
    opts: BulkApproveOptions = {}
): Promise<BulkApproveResult> => {
    const sorted = [...orders].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    const result: BulkApproveResult = { approved: [], failed: [], aborted: false };

    for (const [index, order] of sorted.entries()) {
        if (opts.signal?.aborted) {
            result.aborted = true;
            break;
        }
        const ref: WebOrderRef = { id: order.id, orderNumber: order.order_number };

        if (order.origin !== 'web') {
            result.failed.push({
                ref,
                error: new WebOrderError('invalid_status', 'orders.list.legacyPendingReason'),
                notApprovable: true,
            });
        } else {
            try {
                await approve(order.id);
                result.approved.push(ref);
            } catch (e) {
                result.failed.push({ ref, error: toError(e), notApprovable: false });
            }
        }
        opts.onProgress?.({ done: index + 1, total: sorted.length });
    }

    return result;
};
