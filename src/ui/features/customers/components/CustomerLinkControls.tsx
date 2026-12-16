import React from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, Link2Off } from 'lucide-react';
import { usePermissions } from '../../../../hooks/usePermissions';
import type { Customer } from '../../../../services/customerService';
import { canManageCustomerLink } from './customerLinkRules';
import { useCustomerLinkFlow } from './useCustomerLinkFlow';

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
    if (!canManageCustomerLink(customer, { isAdmin, isSupervisor })) return null;
    return <LinkControlsInner customer={customer} />;
};

const LinkControlsInner: React.FC<{ customer: Customer }> = ({ customer }) => {
    const { t } = useTranslation();
    const { isLinked, startLink, startUnlink, modals } = useCustomerLinkFlow(customer);

    return (
        <>
            {isLinked ? (
                <button type="button" onClick={startUnlink} className={BTN} aria-label={t('customers.link.action_unlink')} title={t('customers.link.action_unlink')}>
                    <Link2Off size={16} />
                </button>
            ) : (
                <button type="button" onClick={startLink} className={BTN} aria-label={t('customers.link.action_link')} title={t('customers.link.action_link')}>
                    <Link2 size={16} />
                </button>
            )}
            {modals}
        </>
    );
};
