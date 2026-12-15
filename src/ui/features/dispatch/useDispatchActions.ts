import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../../context/ToastContext';
import { DispatchError, DispatchStaleError, orderService, toDispatchError } from '../../../services/orderService';
import { Logger } from '../../../utils/logger';

export interface UseDispatchActionsOptions {
    /** El pedido ya cambio de estado (otro usuario): el contenedor refresca el tablero. Se AWAITEA dentro de `run`. */
    onStale?: () => void | Promise<void>;
    /** Despues de asignar/quitar despachador con exito: el contenedor refresca (awaiteado). */
    onAssigned?: () => void | Promise<void>;
}

/**
 * Escrituras de Despacho (R3a, version delgada): sin estado de lista; el tablero lo refresca el contenedor.
 * Cada handler devuelve `Promise<boolean>` (true = se aplico) y avisa por toast. `DispatchStaleError`
 * (WA001 del servidor) = "cambio de estado": toast de advertencia + `await onStale`. Otro `DispatchError` muestra
 * `t(err.i18nKey)` (generic cae al mensaje de la accion). `OrderDetailView` lo usa sin opciones.
 */
export function useDispatchActions({ onStale, onAssigned }: UseDispatchActionsOptions = {}) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    /** Las keys de error vienen del servicio como string (i18nKey): se tipan sueltas como en CustomerLinkError. */
    const tr = useCallback((key: string) => t(key as never), [t]);
    const [isProcessingId, setIsProcessingId] = useState<string | null>(null);

    const onStaleRef = useRef(onStale);
    useEffect(() => { onStaleRef.current = onStale; }, [onStale]);
    const onAssignedRef = useRef(onAssigned);
    useEffect(() => { onAssignedRef.current = onAssigned; }, [onAssigned]);

    const handleStale = useCallback(async () => {
        showToast(t('dispatch.errors.stale'), 'warning');
        await onStaleRef.current?.();
    }, [showToast, t]);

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
                await handleStale();
            } else {
                Logger.error(logMessage, { orderId }, err);
                const specific = err instanceof DispatchError && err.kind !== 'generic';
                showToast(tr(specific ? err.i18nKey : errorKey), 'error');
            }
            return false;
        } finally {
            setIsProcessingId(null);
        }
    }, [showToast, t, tr, handleStale]);

    const handleStartPreparation = useCallback(
        (orderId: string) => run(
            orderId, () => orderService.startPreparation(orderId),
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

    /** R3b: asigna (o quita con `null`) el despachador. true = se aplico; los fallos avisan por toast. */
    const handleAssignDispatcher = useCallback(async (orderId: string, dispatcherId: string | null): Promise<boolean> => {
        setIsProcessingId(orderId);
        try {
            const [item] = await orderService.assignDispatcher([orderId], dispatcherId);
            if (item?.ok) {
                showToast(tr(dispatcherId ? 'dispatch.success_assigned' : 'dispatch.success_unassigned'), 'success');
                await onAssignedRef.current?.();
                return true;
            }
            const failure = toDispatchError({ code: item?.code });
            if (failure instanceof DispatchStaleError) {
                await handleStale();
            } else {
                showToast(tr(failure.kind === 'generic' ? 'dispatch.errors.assign' : failure.i18nKey), 'error');
            }
            return false;
        } catch (err) {
            if (err instanceof DispatchStaleError) {
                await handleStale();
            } else {
                Logger.error('Error al asignar despachador', { orderId }, err);
                const specific = err instanceof DispatchError && err.kind !== 'generic';
                showToast(tr(specific ? err.i18nKey : 'dispatch.errors.assign'), 'error');
            }
            return false;
        } finally {
            setIsProcessingId(null);
        }
    }, [showToast, tr, handleStale]);

    return { isProcessingId, handleStartPreparation, handleCompleteDelivery, handleCancelOrder, handleAssignDispatcher };
}
