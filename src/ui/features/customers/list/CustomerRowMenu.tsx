import React from 'react';
import { useTranslation } from 'react-i18next';
import { History, Link2, Link2Off, Pencil, Power, ShoppingCart, UserCheck } from 'lucide-react';
import type { Customer } from '../../../../services/customerService';
import { usePermissions } from '../../../../hooks/usePermissions';
import { RowActionsMenu, type MenuItem } from '../../../components/RowActionsMenu';
import { useCustomerLinkFlow } from '../components/useCustomerLinkFlow';
import { buildCustomerMenuItems, type CustomerMenuId } from './customerListRules';

/** Callbacks de fila que el contenedor inyecta a tabla y tarjetas. */
export interface CustomerRowActions {
    onOrder: (customer: Customer) => void;
    onAssign: (customer: Customer) => void;
    onHistory: (customer: Customer) => void;
    onEdit: (customer: Customer) => void;
    onStatus: (customer: Customer, next: 'activo' | 'inactivo') => void;
    /** Tras vincular / desvincular con exito (refrescar la fila/conteos). */
    onLinkChanged: () => void;
}

interface CustomerRowMenuProps extends CustomerRowActions {
    customer: Customer;
    presentation: 'popover' | 'sheet';
}

const ICONS: Record<CustomerMenuId, React.ReactNode> = {
    order: <ShoppingCart size={14} />,
    assign: <UserCheck size={14} />,
    history: <History size={14} />,
    edit: <Pencil size={14} />,
    link: <Link2 size={14} />,
    unlink: <Link2Off size={14} />,
    deactivate: <Power size={14} />,
    reactivate: <Power size={14} />,
};

/** Menu "..." de la fila (ACL-07). Cada fila posee su flujo de vinculo (D12), como `CustomerLinkControls` en R5a. */
export const CustomerRowMenu: React.FC<CustomerRowMenuProps> = ({ customer, presentation, onOrder, onAssign, onHistory, onEdit, onStatus, onLinkChanged }) => {
    const { t } = useTranslation();
    const { isAdmin, isSupervisor, canAssignSeller } = usePermissions();
    const link = useCustomerLinkFlow(customer, { onChanged: onLinkChanged });

    const items: MenuItem[] = buildCustomerMenuItems(customer, { canAssignSeller, isAdmin, isSupervisor }).map((entry) => ({
        id: entry.id,
        label: t(`customers.list.menu.${entry.id}`),
        icon: ICONS[entry.id],
        tone: entry.tone,
        separatorBefore: entry.separatorBefore,
    }));

    const handlers: Record<CustomerMenuId, () => void> = {
        order: () => onOrder(customer),
        assign: () => onAssign(customer),
        history: () => onHistory(customer),
        edit: () => onEdit(customer),
        link: link.startLink,
        unlink: link.startUnlink,
        deactivate: () => onStatus(customer, 'inactivo'),
        reactivate: () => onStatus(customer, 'activo'),
    };

    return (
        <>
            <RowActionsMenu
                items={items}
                onSelect={(id) => handlers[id as CustomerMenuId]?.()}
                triggerLabel={t('customers.list.row.menuLabel', { name: customer.business_name })}
                presentation={presentation}
            />
            {link.modals}
        </>
    );
};
