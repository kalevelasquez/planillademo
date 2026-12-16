import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link2Off } from 'lucide-react';
import { useToast } from '../../../../context/ToastContext';
import { useCustomerStore } from '../../../../store/customerStore';
import { ConfirmModal } from '../../../components/ConfirmModal';
import { customerService, CustomerLinkError, type Customer } from '../../../../services/customerService';
import { LinkStoreAccountModal } from './LinkStoreAccountModal';

export interface CustomerLinkFlow {
    isLinked: boolean;
    startLink: () => void;
    startUnlink: () => void;
    /** Modales (vincular / confirmar desvinculo) para renderizar junto al disparador. */
    modals: ReactNode;
}

/**
 * Flujo Vincular / Desvincular una ficha con una cuenta de tienda: estado de los modales + llamadas al servicio.
 * Lo comparten el boton de la lista y el menu del perfil. `onChanged` se llama tras un cambio exitoso.
 */
export const useCustomerLinkFlow = (customer: Customer, { onChanged }: { onChanged?: () => void } = {}): CustomerLinkFlow => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const updateCustomer = useCustomerStore((s) => s.updateCustomer);
    const [linkOpen, setLinkOpen] = useState(false);
    const [unlinkOpen, setUnlinkOpen] = useState(false);
    const [busy, setBusy] = useState(false);

    const handleUnlink = async () => {
        setBusy(true);
        try {
            await customerService.unlinkStoreAccount(customer.id);
            updateCustomer(customer.id, { auth_user_id: null, linked_at: null });
            showToast(t('customers.link.unlink_success'), 'success');
            setUnlinkOpen(false);
            onChanged?.();
        } catch (err) {
            showToast(t((err instanceof CustomerLinkError ? err.i18nKey : 'customers.link.errors.unknown') as never), 'error');
        } finally {
            setBusy(false);
        }
    };

    const modals = (
        <>
            <LinkStoreAccountModal
                customer={customer}
                isOpen={linkOpen}
                onClose={() => setLinkOpen(false)}
                onLinked={() => {
                    updateCustomer(customer.id, { linked_at: new Date().toISOString() });
                    onChanged?.();
                }}
            />
            {unlinkOpen && createPortal(<ConfirmModal
                isOpen={unlinkOpen}
                onClose={() => setUnlinkOpen(false)}
                onConfirm={handleUnlink}
                title={t('customers.link.unlink_title')}
                message={t('customers.link.unlink_message', { name: customer.business_name })}
                confirmLabel={t('customers.link.unlink_confirm')}
                cancelLabel={t('customers.link.cancel')}
                variant="danger"
                Icon={Link2Off}
                isLoading={busy}
            />, document.body)}
        </>
    );

    return {
        isLinked: Boolean(customer.linked_at),
        startLink: () => setLinkOpen(true),
        startUnlink: () => setUnlinkOpen(true),
        modals,
    };
};
