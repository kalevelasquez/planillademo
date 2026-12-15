import { useCallback, useRef, useState } from 'react';
import { orderService } from '../../../../services/orderService';
import { runBulkApprove, type BulkApproveOrder, type BulkApproveResult } from './bulkApprove';

export interface UseBulkApproveOptions {
    /** Refresco de lista + conteos + badges del menu al terminar (lo provee el contenedor). */
    onFinished?: () => void | Promise<void>;
}

/** Aprobacion masiva secuencial (mas antiguo primero) con progreso, aborto y resumen. */
export function useBulkApprove({ onFinished }: UseBulkApproveOptions) {
    const [isRunning, setIsRunning] = useState(false);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [result, setResult] = useState<BulkApproveResult | null>(null);
    const controllerRef = useRef<AbortController | null>(null);

    const run = useCallback(async (orders: BulkApproveOrder[]) => {
        if (controllerRef.current) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setIsRunning(true);
        setResult(null);
        setProgress({ done: 0, total: orders.length });
        try {
            const res = await runBulkApprove(orders, id => orderService.approveWebOrder(id), {
                signal: controller.signal,
                onProgress: setProgress,
            });
            setResult(res);
        } finally {
            controllerRef.current = null;
            setIsRunning(false);
        }
        await onFinished?.();
    }, [onFinished]);

    const abort = useCallback(() => controllerRef.current?.abort(), []);
    const dismissResult = useCallback(() => setResult(null), []);

    return { run, abort, isRunning, progress, result, dismissResult };
}
