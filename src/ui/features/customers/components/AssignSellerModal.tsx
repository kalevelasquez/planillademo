import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Customer } from '../../../../services/customerService';
import type { Profile } from '../../../../services/tenantService';
import { Button } from '../../../components/Button';

interface AssignSellerModalProps {
    isOpen: boolean;
    customer: Customer;
    sellers: Profile[];
    isSaving: boolean;
    /** La ultima asignacion fallo: el modal sigue abierto y lo avisa. */
    hasError?: boolean;
    onClose: () => void;
    /** Misma firma que `useCustomerManagement.handleAssignSeller` ('unassigned' = quitar vendedor). */
    onAssign: (customerId: string, sellerId: string) => void | Promise<void>;
}

const Inner: React.FC<Omit<AssignSellerModalProps, 'isOpen'>> = ({ customer, sellers, isSaving, hasError = false, onClose, onAssign }) => {
    const { t } = useTranslation();
    const [value, setValue] = useState(customer.assigned_seller_id || 'unassigned');
    const current = customer.assigned_seller_id;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-md bg-black/40 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t('customerProfile.assign.title')}>
            <div className="bg-white rounded-lg shadow-modals w-[95vw] md:w-[420px] max-w-full flex flex-col gap-md p-lg" onClick={(e) => e.stopPropagation()}>
                <h2 className="text-h2 text-heading">{t('customerProfile.assign.title')}</h2>
                <p className="text-body text-text-secondary">{customer.business_name}</p>
                <select
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    className="w-full bg-surface border border-border rounded p-sm text-body text-heading focus:outline-none focus:border-primary"
                >
                    <option value="unassigned">{t('customerProfile.assign.unassigned')}</option>
                    {current && !sellers.some((s) => s.id === current) && (
                        <option value={current}>{customer.seller?.full_name || current}</option>
                    )}
                    {sellers
                        .filter((s) => s.role === 'vendedor' || s.id === current)
                        .map((s) => (
                            <option key={s.id} value={s.id}>{s.full_name}</option>
                        ))}
                </select>
                {hasError && <p role="alert" className="text-caption text-error">{t('customerProfile.assign.error')}</p>}
                <div className="flex justify-end gap-sm">
                    <Button variant="ghost" onClick={onClose}>{t('customerProfile.assign.cancel')}</Button>
                    <Button onClick={() => onAssign(customer.id, value)} disabled={isSaving}>{t('customerProfile.assign.confirm')}</Button>
                </div>
            </div>
        </div>
    );
};

/** Modal de reasignacion de vendedor (R5a D12). Se remonta al abrir para tomar el vendedor vigente. */
export const AssignSellerModal: React.FC<AssignSellerModalProps> = ({ isOpen, ...rest }) =>
    isOpen ? <Inner {...rest} /> : null;
