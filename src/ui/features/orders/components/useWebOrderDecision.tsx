import { useCallback, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { ConfirmModal } from '../../../components/ConfirmModal';
import { useToast } from '../../../../context/ToastContext';
import { orderService, WebOrderError } from '../../../../services/orderService';

export interface WebOrderRef {
    id: string;
    orderNumber: string;
}

type Decision = { type: 'approve' | 'reject'; order: WebOrderRef };

/**
 * Aprobar / Rechazar un pedido web con ConfirmModal (D2.2 / D2.6).
 * - Aprobar: confirma y llama approve_web_order. Un error (p. ej. stock insuficiente) se muestra
 *   DENTRO del modal, que queda abierto para que se lea el detalle (producto/lote/cantidades).
 * - Rechazar: exige un motivo no vacio; en blanco NO llama al servicio.
 * `onDone` se invoca tras una accion exitosa o cuando el pedido ya cambio de estado (para refrescar).
 */
export function useWebOrderDecision(onDone: () => void) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const [decision, setDecision] = useState<Decision | null>(null);
    const [reason, setReason] = useState('');
    const [error, setError] = useState<WebOrderError | null>(null);
    const [busy, setBusy] = useState(false);

    const close = useCallback(() => {
        if (busy) return;
        setDecision(null);
        setReason('');
        setError(null);
    }, [busy]);

    const open = (type: Decision['type'], order: WebOrderRef) => {
        setReason('');
        setError(null);
        setDecision({ type, order });
    };

    const confirm = async () => {
        if (!decision || busy) return;
        const { type, order } = decision;
        setError(null);
        if (type === 'reject' && reason.trim() === '') {
            setError(new WebOrderError('invalid_reason', 'orders.web.rejectReasonRequired'));
            return;
        }
        setBusy(true);
        try {
            if (type === 'approve') {
                await orderService.approveWebOrder(order.id);
                showToast(t('orders.web.approved', { number: order.orderNumber }), 'success');
            } else {
                await orderService.rejectWebOrder(order.id, reason);
                showToast(t('orders.web.rejected', { number: order.orderNumber }), 'success');
            }
            setDecision(null);
            setReason('');
            onDone();
        } catch (e) {
            const err = e instanceof WebOrderError ? e : new WebOrderError('generic', 'orders.web.errors.generic');
            setError(err);
            // el pedido ya no esta Pending (o no existe): la lista quedo desactualizada
            if (err.kind === 'invalid_status' || err.kind === 'not_found') onDone();
        } finally {
            setBusy(false);
        }
    };

    const isReject = decision?.type === 'reject';
    const number = decision?.order.orderNumber ?? '';

    const modal = (
        <ConfirmModal
            isOpen={decision !== null}
            onClose={close}
            onConfirm={confirm}
            title={isReject ? t('orders.web.rejectTitle', { number }) : t('orders.web.approveTitle', { number })}
            confirmLabel={t('common.confirm', 'Confirmar')}
            cancelLabel={t('common.cancel', 'Cancelar')}
            variant={isReject ? 'danger' : 'success'}
            Icon={isReject ? XCircle : CheckCircle2}
            isLoading={busy}
            message={
                <div className="flex flex-col gap-3 text-left">
                    <p className="text-center">{isReject ? t('orders.web.rejectMessage') : t('orders.web.approveMessage')}</p>
                    {isReject && (
                        <div className="flex flex-col gap-1">
                            <label htmlFor="web-order-reject-reason" className="text-caption font-bold text-heading">
                                {t('orders.web.rejectReason')}
                            </label>
                            <textarea
                                id="web-order-reject-reason"
                                value={reason}
                                maxLength={500}
                                rows={3}
                                onChange={(ev) => {
                                    setReason(ev.target.value);
                                    // la validacion "motivo obligatorio" se limpia apenas hay texto (no toca errores del servidor)
                                    if (ev.target.value.trim() !== '') {
                                        setError((prev) => (prev?.kind === 'invalid_reason' ? null : prev));
                                    }
                                }}
                                placeholder={t('orders.web.rejectReasonPlaceholder')}
                                className="w-full border border-border rounded-lg px-3 py-2 text-body text-heading focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                            />
                        </div>
                    )}
                    {error && (
                        <div role="alert" className="p-sm bg-error/10 border border-error/20 rounded-md text-error text-caption font-medium">
                            <p className="font-bold">{t(error.i18nKey as ParseKeys)}</p>
                            {error.serverMessage && <p className="mt-1 break-words font-normal">{error.serverMessage}</p>}
                        </div>
                    )}
                </div>
            }
        />
    );

    return {
        busy,
        requestApprove: (order: WebOrderRef) => open('approve', order),
        requestReject: (order: WebOrderRef) => open('reject', order),
        modal,
    };
}
