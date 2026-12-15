import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import {
    AlertTriangle, Ban, Check, Copy, Eye, FileText, MessageCircle, Pencil, Send, Trash2, Truck, User, X,
} from 'lucide-react';
import type { OrderDTO } from '../../../../services/orderService';
import { Badge } from '../../../components/Badge';
import { RowActionsMenu, type MenuItem } from '../../../components/RowActionsMenu';
import { computeAvailability, type AvailabilityItem } from './orderAvailability';
import { formatWaiting } from './orderWaiting';
import { getOrderRowActions, type RowActionIcon, type RowActionId } from './orderRowActions';

export interface OrdersTableProps {
    orders: OrderDTO[];
    /** `fetchedAt` de la respuesta: base de "Esperando" (sin Date.now() en render). */
    now: Date;
    canApprove: boolean;
    canCancel: boolean;
    canDispatch: boolean;
    /** `despacho.can_edit`: gate de "Empezar a preparar" (R3b). */
    canDispatchEdit: boolean;
    selectedIds: ReadonlySet<string>;
    onToggleSelect: (id: string) => void;
    /** `true` = seleccionar todas las filas seleccionables de la pagina; `false` = limpiar. */
    onToggleAll: (select: boolean) => void;
    expandedId: string | null;
    onToggleExpand: (id: string) => void;
    onAction: (action: RowActionId, order: OrderDTO) => void;
}

type Channel = 'whatsapp' | 'web' | 'internal';
const getChannel = (order: OrderDTO): Channel =>
    order.channel === 'whatsapp' ? 'whatsapp' : order.origin === 'web' ? 'web' : 'internal';

export const ChannelBadge: React.FC<{ order: OrderDTO }> = ({ order }) => {
    const { t } = useTranslation();
    const channel = getChannel(order);
    const variant = channel === 'internal' ? 'neutral' : channel;
    return <Badge variant={variant} label={t(`orders.list.channel.${channel}` as ParseKeys)} />;
};

export const SellerText: React.FC<{ order: OrderDTO }> = ({ order }) => {
    const { t } = useTranslation();
    const name = order.creator?.full_name;
    return name
        ? <span className="text-heading">{name}</span>
        : <span className="text-text-secondary">{t('orders.list.unassigned')}</span>;
};

export const WaitingCell: React.FC<{ createdAt: string; now: Date }> = ({ createdAt, now }) => {
    const { t } = useTranslation();
    const w = formatWaiting(createdAt, now);
    const label = t(`orders.list.waiting.${w.unit}` as ParseKeys, { count: w.value });
    if (!w.overdue) return <span className="text-text-secondary">{label}</span>;
    return (
        <span
            title={t('orders.list.waiting.overdue')}
            className="inline-flex items-center gap-1 font-semibold text-status-alert-fg"
        >
            <AlertTriangle size={14} aria-hidden="true" />
            {label}
        </span>
    );
};

export const AvailabilityCell: React.FC<{ order: OrderDTO }> = ({ order }) => {
    const { t } = useTranslation();
    if (!order.order_items) return <span className="text-text-secondary">—</span>;
    const availability = computeAvailability(order.order_items as unknown as AvailabilityItem[]);
    return availability.kind === 'ok'
        ? <Badge variant="ok" label={t('orders.list.availability.ok')} />
        : <Badge variant="alert" label={t('orders.list.availability.short', { count: availability.missingProducts })} />;
};

export const PaymentText: React.FC<{ order: OrderDTO }> = ({ order }) => {
    const { t } = useTranslation();
    return <span className="text-text-secondary">{t(order.origin === 'web' ? 'orders.list.payment.cod' : 'orders.list.payment.none')}</span>;
};

const ICONS: Record<RowActionIcon, React.ComponentType<{ size?: number }>> = {
    check: Check, x: X, eye: Eye, message: MessageCircle, edit: Pencil, copy: Copy,
    trash: Trash2, truck: Truck, file: FileText, send: Send, ban: Ban, user: User,
};

interface OrderRowMenuProps {
    order: OrderDTO;
    canApprove: boolean;
    canCancel: boolean;
    canDispatch: boolean;
    /** `despacho.can_edit`: gate de "Empezar a preparar". */
    canDispatchEdit: boolean;
    onAction: (action: RowActionId, order: OrderDTO) => void;
    presentation?: 'popover' | 'sheet';
}

/** Menu "…" de una fila/tarjeta: unica fuente de reglas = getOrderRowActions. */
export const OrderRowMenu: React.FC<OrderRowMenuProps> = ({ order, canApprove, canCancel, canDispatch, canDispatchEdit, onAction, presentation }) => {
    const { t } = useTranslation();
    const items: MenuItem[] = getOrderRowActions(order, { canApprove, canCancel, canDispatch, canDispatchEdit }).map(a => {
        const Icon = ICONS[a.icon];
        return {
            id: a.id,
            label: t(a.labelKey as ParseKeys),
            icon: <Icon size={16} />,
            tone: a.tone,
            disabled: !!a.disabledReasonKey,
            disabledReason: a.disabledReasonKey ? t(a.disabledReasonKey as ParseKeys) : undefined,
            separatorBefore: a.separatorBefore,
        };
    });
    return (
        <RowActionsMenu
            items={items}
            triggerLabel={t('orders.list.actions.menu')}
            presentation={presentation}
            onSelect={id => onAction(id as RowActionId, order)}
        />
    );
};
