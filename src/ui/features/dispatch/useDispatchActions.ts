import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../../context/ToastContext';
import { DispatchStaleError, orderService } from '../../../services/orderService';
import { Logger } from '../../../utils/logger';

export interface UseDispatchActionsOptions {
    /** El pedido ya cambio de estado (otro usuario): el contenedor refresca el tablero. */
    onStale?: () => void;
}

/**
 * Escrituras de Despacho (R3a, version delgada): sin estado de lista; el tablero lo refresca el contenedor.
 * Cada handler devuelve `Promise<boolean>` (true = se aplico) y avisa por toast. `DispatchStaleError`
 * (0 filas afectadas) = "cambio de estado": toast de advertencia + `onStale`. `OrderDetailView` lo usa sin opciones.
 */
export function useDispatchActions({ onStale }: UseDispatchActionsOptions = {}) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const [isProcessingId, setIsProcessingId] = useState<string | null>(null);

    const onStaleRef = useRef(onStale);
    useEffect(() => { onStaleRef.current = onStale; }, [onStale]);

    const run = useCallback(async (
        orderId: string,
        action: () => Promise<void>,
        successKey: 'dispatch.success_prep_started' | 'dispatch.success_delivered' | 'dispatch.success_cancelled',
        errorKey: 'dispatch.errors.start' | 'dispatch.errors.deliver' | 'dispatch.errors.cancel',
        logMessage: string
    ): Promise<boolean> => {
        setIsProcessingId(orderId);
        try {
            await action();
            showToast(t(successKey), 'success');
            return true;
        } catch (err) {
            if (err instanceof DispatchStaleError) {
                showToast(t('dispatch.errors.stale'), 'warning');
                onStaleRef.current?.();
            } else {
                Logger.error(logMessage, { orderId }, err);
                showToast(t(errorKey), 'error');
            }
            return false;
        } finally {
            setIsProcessingId(null);
        }
    }, [showToast, t]);

    const handleStartPreparation = useCallback(
        (orderId: string, userId: string) => run(
            orderId, () => orderService.startPreparation(orderId, userId),
            'dispatch.success_prep_started', 'dispatch.errors.start', 'Error al iniciar preparación de pedido'
        ), [run]);

    const handleCompleteDelivery = useCallback(
        (orderId: string) => run(
            orderId, () => orderService.completeDelivery(orderId),
            'dispatch.success_delivered', 'dispatch.errors.deliver', 'Error al completar despacho de pedido'
        ), [run]);

    const handleCancelOrder = useCallback(
        (orderId: string) => run(
            orderId, () => orderService.cancelDispatchOrder(orderId),
            'dispatch.success_cancelled', 'dispatch.errors.cancel', 'Error al cancelar pedido (Despacho)'
        ), [run]);

    return { isProcessingId, handleStartPreparation, handleCompleteDelivery, handleCancelOrder };
}
