import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { customerService, type Customer } from '../../../../services/customerService';
import { useCustomerStore } from '../../../../store/customerStore';
import { useToast } from '../../../../context/ToastContext';
import { Logger } from '../../../../utils/logger';
import { ConfirmModal } from '../../../components/ConfirmModal';

type NextStatus = 'activo' | 'inactivo';

interface Request {
    customer: Pick<Customer, 'id' | 'business_name'>;
    next: NextStatus;
}

export interface UseCustomerStatusChangeOptions {
    /** Tras un cambio exitoso (el store ya esta actualizado). */
    onChanged?: () => void;
}

/**
 * Desactivar / Reactivar un cliente con confirmacion (extraido de `ProfileActionsMenu`, R4b D9). Nunca toca
 * `deleted_at`. `request(customer, next)` abre la confirmacion; `modal` debe renderizarse una vez.
 */
export function useCustomerStatusChange({ onChanged }: UseCustomerStatusChangeOptions = {}) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const { updateCustomer } = useCustomerStore();
    const [pending, setPending] = useState<Request | null>(null);
    const [isChanging, setIsChanging] = useState(false);

    const request = (customer: Request['customer'], next: NextStatus) => setPending({ customer, next });

    const handleConfirm = async () => {
        if (isChanging || !pending) return;
        const { customer, next } = pending;
        setIsChanging(true);
        try {
            await customerService.updateCustomer(customer.id, { status: next });
            updateCustomer(customer.id, { status: next });
            showToast(t('customerProfile.status.success'), 'success');
            setPending(null);
            onChanged?.();
        } catch (err) {
            Logger.error('Error al cambiar el estado del cliente', { customerId: customer.id, nextStatus: next }, err);
            showToast(t('customerProfile.status.error'), 'error');
            setPending(null);
        } finally {
            setIsChanging(false);
        }
    };

    const deactivating = pending?.next === 'inactivo';
    const modal: React.ReactNode = (
        <ConfirmModal
            isOpen={pending !== null}
            onClose={() => setPending(null)}
            onConfirm={handleConfirm}
            title={t(deactivating ? 'customerProfile.status.deactivateTitle' : 'customerProfile.status.reactivateTitle')}
            message={t(deactivating ? 'customerProfile.status.deactivateMessage' : 'customerProfile.status.reactivateMessage', { name: pending?.customer.business_name ?? '' })}
            confirmLabel={t(deactivating ? 'customerProfile.status.confirmDeactivate' : 'customerProfile.status.confirmReactivate')}
            cancelLabel={t('customerProfile.status.cancel')}
            variant={deactivating ? 'danger' : 'primary'}
            isLoading={isChanging}
        />
    );

    return { request, modal, isChanging };
}
