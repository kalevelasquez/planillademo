import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link2, Link2Off } from 'lucide-react';
import { usePermissions } from '../../../../hooks/usePermissions';
import { useToast } from '../../../../context/ToastContext';
import { useCustomerStore } from '../../../../store/customerStore';
import { ConfirmModal } from '../../../components/ConfirmModal';
import { customerService, CustomerLinkError, type Customer } from '../../../../services/customerService';
import { LinkStoreAccountModal } from './LinkStoreAccountModal';

/** Badge "Vinculado": la ficha tiene una cuenta de tienda vinculada (`linked_at`). */
export const LinkedBadge: React.FC<{ linkedAt?: string | null }> = ({ linkedAt }) => {
    const { t } = useTranslation();
    if (!linkedAt) return null;
    return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-bold uppercase tracking-wider w-fit">
            <Link2 size={10} />
            {t('customers.link.badge')}
        </span>
    );
};

const BTN = 'p-2 text-text-secondary hover:text-primary transition-colors bg-surface border border-border rounded-md';

/**
 * Boton Vincular / Desvincular (solo admin y supervisor; el servidor lo valida igual).
 * No aplica a invitados de WhatsApp ni a fichas creadas por la propia cuenta de tienda.
 */
export const CustomerLinkControls: React.FC<{ customer: Customer }> = ({ customer }) => {
    const { isAdmin, isSupervisor } = usePermissions();
    if (!(isAdmin || isSupervisor)) return null;
    if (customer.source === 'whatsapp') return null;
    if (!customer.linked_at && customer.auth_user_id) return null;
    return <LinkControlsInner customer={customer} />;
};

const LinkControlsInner: React.FC<{ customer: Customer }> = ({ customer }) => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const updateCustomer = useCustomerStore((s) => s.updateCustomer);
    const [linkOpen, setLinkOpen] = useState(false);
    const [unlinkOpen, setUnlinkOpen] = useState(false);
    const [busy, setBusy] = useState(false);

    const isLinked = Boolean(customer.linked_at);

    const handleUnlink = async () => {
        setBusy(true);
        try {
            await customerService.unlinkStoreAccount(customer.id);
            updateCustomer(customer.id, { auth_user_id: null, linked_at: null });
            showToast(t('customers.link.unlink_success'), 'success');
            setUnlinkOpen(false);
        } catch (err) {
            showToast(t((err instanceof CustomerLinkError ? err.i18nKey : 'customers.link.errors.unknown') as never), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            {isLinked ? (
                <button type="button" onClick={() => setUnlinkOpen(true)} className={BTN} aria-label={t('customers.link.action_unlink')} title={t('customers.link.action_unlink')}>
                    <Link2Off size={16} />
                </button>
            ) : (
                <button type="button" onClick={() => setLinkOpen(true)} className={BTN} aria-label={t('customers.link.action_link')} title={t('customers.link.action_link')}>
                    <Link2 size={16} />
                </button>
            )}
            <LinkStoreAccountModal
                customer={customer}
                isOpen={linkOpen}
                onClose={() => setLinkOpen(false)}
                onLinked={() => updateCustomer(customer.id, { linked_at: new Date().toISOString() })}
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
};
