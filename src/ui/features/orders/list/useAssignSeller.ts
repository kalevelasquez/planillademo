import { useCallback, useRef, useState } from 'react';
import { orderService, WebOrderError } from '../../../../services/orderService';
import { summarizeAssignResult, type AssignSummary } from './assignSeller';

export interface UseAssignSellerOptions {
    /** Refresco de lista + conteos + badges y limpieza de seleccion al terminar (lo provee el contenedor). */
    onFinished?: () => void | Promise<void>;
}

/** Asignacion de vendedor en una sola llamada (RPC con resultado por pedido). */
export function useAssignSeller({ onFinished }: UseAssignSellerOptions) {
    const [isRunning, setIsRunning] = useState(false);
    const [summary, setSummary] = useState<AssignSummary | null>(null);
    const [error, setError] = useState<WebOrderError | null>(null);
    const runningRef = useRef(false);

    const run = useCallback(async (ids: string[], sellerId: string) => {
        if (runningRef.current) return;
        runningRef.current = true;
        setIsRunning(true);
        setSummary(null);
        setError(null);
        let finished = false;
        try {
            const items = await orderService.assignSeller(ids, sellerId);
            setSummary(summarizeAssignResult(items));
            finished = true;
        } catch (err) {
            setError(err instanceof WebOrderError ? err : new WebOrderError('generic', 'orders.web.errors.generic'));
        } finally {
            runningRef.current = false;
            setIsRunning(false);
        }
        if (finished) await onFinished?.();
    }, [onFinished]);

    const reset = useCallback(() => { setSummary(null); setError(null); }, []);

    return { run, isRunning, summary, error, reset };
}
