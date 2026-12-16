import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, Link2Off, Pencil, Power, UserCheck } from 'lucide-react';
import { customerService, type Customer } from '../../../../services/customerService';
import { useCustomerStore } from '../../../../store/customerStore';
import { useToast } from '../../../../context/ToastContext';
import { usePermissions } from '../../../../hooks/usePermissions';
import { useMediaQuery } from '../../../../hooks/useMediaQuery';
import { Logger } from '../../../../utils/logger';
import { RowActionsMenu, type MenuItem } from '../../../components/RowActionsMenu';
import { ConfirmModal } from '../../../components/ConfirmModal';
import { CustomerFormModal } from '../components/CustomerFormModal';
import { AssignSellerModal } from '../components/AssignSellerModal';
import { canManageCustomerLink } from '../components/customerLinkRules';
import { useCustomerLinkFlow } from '../components/useCustomerLinkFlow';
import { useCustomerManagement } from '../hooks/useCustomerManagement';

interface ProfileActionsMenuProps {
    customer: Customer;
    /** Tras cualquier cambio exitoso: recarga el bloque del cliente. */
    onChanged: () => void;
}

/** Menu "..." del encabezado del perfil (ACP-03): editar, asignar vendedor, vincular, activar/desactivar. */
export const ProfileActionsMenu: React.FC<ProfileActionsMenuProps> = ({ customer, onChanged }) => {
    const { t } = useTranslation();
    const { isAdmin, isSupervisor, canAssignSeller } = usePermissions();
    const isDesktop = useMediaQuery('(min-width: 1024px)');
    const { showToast } = useToast();
    const { updateCustomer } = useCustomerStore();
    const mgmt = useCustomerManagement({ onCustomerChanged: onChanged });
    const link = useCustomerLinkFlow(customer, { onChanged });

    const [assignOpen, setAssignOpen] = useState(false);
    const [assignFailed, setAssignFailed] = useState(false);
    const [statusConfirmOpen, setStatusConfirmOpen] = useState(false);
    const [isChangingStatus, setIsChangingStatus] = useState(false);

    const isActive = customer.status === 'activo';
    const nextStatus = isActive ? 'inactivo' : 'activo';
    const canLink = canManageCustomerLink(customer, { isAdmin, isSupervisor });

    const items: MenuItem[] = [
        { id: 'edit', label: t('customerProfile.menu.edit'), icon: <Pencil size={14} /> },
        ...(canAssignSeller ? [{ id: 'assign', label: t('customerProfile.menu.assignSeller'), icon: <UserCheck size={14} /> }] : []),
        ...(canLink
            ? [link.isLinked
                ? { id: 'unlink', label: t('customers.link.action_unlink'), icon: <Link2Off size={14} /> }
                : { id: 'link', label: t('customers.link.action_link'), icon: <Link2 size={14} /> }]
            : []),
        {
            id: 'status',
            label: t(isActive ? 'customerProfile.menu.deactivate' : 'customerProfile.menu.reactivate'),
            icon: <Power size={14} />,
            tone: isActive ? 'destructive' : 'default',
            separatorBefore: true,
        },
    ];

    const onSelect = (id: string) => {
        if (id === 'edit') mgmt.openEditModal(customer);
        else if (id === 'assign') setAssignOpen(true);
        else if (id === 'link') link.startLink();
        else if (id === 'unlink') link.startUnlink();
        else if (id === 'status') setStatusConfirmOpen(true);
    };

    const handleConfirmStatus = async () => {
        if (isChangingStatus) return;
        setIsChangingStatus(true);
        try {
            await customerService.updateCustomer(customer.id, { status: nextStatus });
            updateCustomer(customer.id, { status: nextStatus });
            showToast(t('customerProfile.status.success'), 'success');
            setStatusConfirmOpen(false);
            onChanged();
        } catch (err) {
            Logger.error('Error al cambiar el estado del cliente', { customerId: customer.id, nextStatus }, err);
            showToast(t('customerProfile.status.error'), 'error');
            setStatusConfirmOpen(false);
        } finally {
            setIsChangingStatus(false);
        }
    };

    return (
        <>
            <RowActionsMenu
                items={items}
                onSelect={onSelect}
                triggerLabel={t('customerProfile.menu.trigger')}
                presentation={isDesktop ? 'popover' : 'sheet'}
            />
            <CustomerFormModal
                isOpen={mgmt.isModalOpen}
                formData={mgmt.formData}
                isSubmitting={mgmt.isSubmitting}
                error={mgmt.error}
                updateField={mgmt.updateField}
                closeModal={mgmt.closeModal}
                handleSaveCustomer={mgmt.handleSaveCustomer}
                sellers={mgmt.sellers}
                canAssignSeller={canAssignSeller}
                linkedAt={customer.linked_at}
            />
            <AssignSellerModal
                isOpen={assignOpen}
                customer={customer}
                sellers={mgmt.sellers}
                isSaving={mgmt.isAssigningSeller !== null}
                hasError={assignFailed}
                onClose={() => { setAssignOpen(false); setAssignFailed(false); }}
                onAssign={async (id, sellerId) => {
                    setAssignFailed(false);
                    const ok = await mgmt.handleAssignSeller(id, sellerId);
                    if (ok) setAssignOpen(false);
                    else setAssignFailed(true);
                }}
            />
            {link.modals}
            <ConfirmModal
                isOpen={statusConfirmOpen}
                onClose={() => setStatusConfirmOpen(false)}
                onConfirm={handleConfirmStatus}
                title={t(isActive ? 'customerProfile.status.deactivateTitle' : 'customerProfile.status.reactivateTitle')}
                message={t(isActive ? 'customerProfile.status.deactivateMessage' : 'customerProfile.status.reactivateMessage', { name: customer.business_name })}
                confirmLabel={t(isActive ? 'customerProfile.status.confirmDeactivate' : 'customerProfile.status.confirmReactivate')}
                cancelLabel={t('customerProfile.status.cancel')}
                variant={isActive ? 'danger' : 'primary'}
                isLoading={isChangingStatus}
            />
        </>
    );
};
