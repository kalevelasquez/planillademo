import React from 'react';
import { useTranslation } from 'react-i18next';
import type { OrderDTO } from '../../../../services/orderService';
import { DispatchActionsMenu } from '../DispatchActionsMenu';
import { getDispatchActions, type DispatchActionId } from '../dispatchActions';
import { goodsSummary, shortDate, shortFolio } from '../dispatchFormat';

export interface DispatchCardProps {
    order: OrderDTO;
    /** El panel lateral de ESTE pedido esta abierto: borde resaltado. */
    isOpen: boolean;
    canDispatch: boolean;
    canCancel: boolean;
    onOpen: (order: OrderDTO) => void;
    onAction: (action: DispatchActionId, order: OrderDTO) => void;
    menuPresentation?: 'popover' | 'sheet';
}

/** Tarjeta del tablero: presentacional (props in, callbacks out). Clic en la tarjeta abre el panel. */
export const DispatchCard: React.FC<DispatchCardProps> = ({
    order, isOpen, canDispatch, canCancel, onOpen, onAction, menuPresentation,
}) => {
    const { t, i18n } = useTranslation();
    const folio = shortFolio(order.order_number);
    const summary = goodsSummary(order.order_items);
    const actions = getDispatchActions(order, { canDispatch, canCancel });
    const dispatcherName = order.dispatcher?.full_name;

    return (
        <article
            data-testid="dispatch-card"
            onClick={() => onOpen(order)}
            className={`cursor-pointer rounded-lg border bg-surface-paper p-3 shadow-[0_1px_2px_rgba(14,42,32,0.04)] transition-colors hover:border-primary/50 ${
                isOpen ? 'border-primary ring-1 ring-primary/30' : 'border-border'
            }`}
        >
            <div className="flex items-start justify-between gap-2">
                <button
                    type="button"
                    className="min-w-0 flex-1 text-left text-body font-bold leading-tight text-heading focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                >
                    {order.customers?.business_name ?? ''}
                </button>
                {/* El menu NO abre el panel: se corta la propagacion hacia la tarjeta. */}
                <div onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} className="shrink-0">
                    <DispatchActionsMenu
                        actions={actions}
                        triggerLabel={t('dispatch.card.menu')}
                        presentation={menuPresentation}
                        onSelect={id => onAction(id, order)}
                    />
                </div>
            </div>
            <p className="mt-0.5 font-mono text-caption text-text-secondary">
                <span>{folio.prefix}</span><span className="font-bold text-heading">{folio.tail}</span>
            </p>
            <p className="mt-1 text-caption font-semibold text-heading">
                {summary.kind === 'boxes' && t('dispatch.card.boxes', { count: summary.boxes, name: summary.name })}
                {summary.kind === 'products' && t('dispatch.card.products', { count: summary.count, names: summary.names.join(', ') })}
                {summary.kind === 'empty' && t('dispatch.card.noGoods')}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-caption text-text-secondary">
                <span>{shortDate(order.created_at, i18n.language)}</span>
                {order.handled_by ? (
                    <span>
                        <span>{t('dispatch.card.dispatches')}</span>{' '}
                        <span className="font-bold text-heading">{dispatcherName ?? '—'}</span>
                    </span>
                ) : (
                    <span className="font-semibold text-status-alert-fg">{t('dispatch.unassigned')}</span>
                )}
            </p>
        </article>
    );
};
