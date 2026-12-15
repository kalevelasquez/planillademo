import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { Check, MapPin, MessageCircle } from 'lucide-react';
import type { OrderDTO } from '../../../../services/orderService';
import { Button } from '../../../components/Button';
import { SidePanel } from '../../../components/SidePanel';
import { StatusBadge } from '../../../components/StatusBadge';
import { formatPhoneForDisplay } from '../../../../utils/phoneUtils';
import { fmtMoney } from '../../orders/list/ordersTableHelpers';
import { DispatchActionsMenu } from '../DispatchActionsMenu';
import {
    getDispatchActions, getPanelMenuActions, getPanelPrimaryAction, type DispatchActionId,
} from '../dispatchActions';
import { mapsUrl, shortDateTime, shortFolio, telUrl, whatsappUrl } from '../dispatchFormat';
import { DispatchGoodsTable } from './DispatchGoodsTable';

export interface DispatchPanelProps {
    order: OrderDTO;
    canDispatch: boolean;
    canCancel: boolean;
    /** Hay una escritura en curso sobre ESTE pedido: el boton primario se deshabilita. */
    isProcessing: boolean;
    onAction: (action: DispatchActionId, order: OrderDTO) => void;
    onClose: () => void;
}

const SECTION = 'rounded-lg bg-surface-soft p-3';
const LABEL = 'text-[10px] font-bold uppercase tracking-wider text-text-secondary';

/**
 * Panel lateral del pedido (R3a). Presentacional: todo llega por props. El Despachador es solo lectura
 * (asignar/reasignar llega en R3b). El "cargado" de la mercaderia se reinicia al cambiar de pedido
 * (`key={order.id}` en la tabla).
 */
export const DispatchPanel: React.FC<DispatchPanelProps> = ({
    order, canDispatch, canCancel, isProcessing, onAction, onClose,
}) => {
    const { t, i18n } = useTranslation();
    const customerNameId = useId();
    const customer = order.customers;
    const folio = shortFolio(order.order_number);
    const actions = getDispatchActions(order, { canDispatch, canCancel });
    const primary = getPanelPrimaryAction(actions);
    const menuActions = getPanelMenuActions(actions);
    const map = mapsUrl(customer);
    const tel = telUrl(customer?.phone);
    const whatsapp = whatsappUrl(customer?.phone);
    const place = [customer?.municipality, customer?.department].filter(Boolean).join(', ');

    const title = (
        <div className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={order.status} />
                <span className="text-caption text-text-secondary">
                    {t('dispatch.panel.receivedOn', { date: shortDateTime(order.created_at, i18n.language) })}
                </span>
            </div>
            <h2 id={customerNameId} className="mt-1 font-display text-h2 font-bold leading-tight text-heading">{customer?.business_name ?? ''}</h2>
            <p className="font-mono text-caption text-text-secondary">
                <span>{folio.prefix}</span><span className="font-bold text-heading">{folio.tail}</span>
            </p>
            <p className="text-caption text-text-secondary">
                {order.creator?.full_name && (
                    <>
                        <span>{t('dispatch.panel.seller')}</span>{' '}
                        <span className="font-bold text-heading">{order.creator.full_name}</span>
                        {' · '}
                    </>
                )}
                <span>{t('dispatch.panel.total')}</span>{' '}
                <span className="font-bold text-heading">{fmtMoney(order.total_amount)}</span>{' '}
                <span>{t('dispatch.panel.cod')}</span>
            </p>
        </div>
    );

    const footer = primary || menuActions.length > 0 ? (
        <div className="flex items-center gap-2">
            {primary && (
                <Button
                    className="min-w-0 flex-1 gap-2"
                    disabled={isProcessing}
                    aria-busy={isProcessing}
                    onClick={() => onAction(primary.id, order)}
                >
                    <Check size={16} aria-hidden="true" />
                    {t(primary.labelKey as ParseKeys)}
                </Button>
            )}
            {menuActions.length > 0 && (
                <div className="ml-auto shrink-0">
                    <DispatchActionsMenu
                        actions={menuActions}
                        triggerLabel={t('dispatch.panel.menu')}
                        onSelect={id => onAction(id, order)}
                        elevated
                    />
                </div>
            )}
        </div>
    ) : undefined;

    return (
        <SidePanel isOpen onClose={onClose} title={title} titleId={customerNameId} closeLabel={t('dispatch.panel.close')} footer={footer}>
            <div className="flex flex-col gap-4">
                <section className={SECTION}>
                    <p className={LABEL}>{t('dispatch.panel.address')}</p>
                    {customer?.address ? (
                        <>
                            <p className="mt-1 flex items-start gap-1.5 text-body font-bold text-heading">
                                <MapPin size={14} className="mt-1 shrink-0 text-text-secondary" aria-hidden="true" />
                                <span>{customer.address}{place && <span className="block text-caption font-normal text-text-secondary">{place}</span>}</span>
                            </p>
                            {map && (
                                <a
                                    href={map} target="_blank" rel="noopener noreferrer"
                                    className="mt-1 inline-block text-caption font-semibold text-heading underline"
                                >
                                    {t('dispatch.panel.openMap')}
                                </a>
                            )}
                        </>
                    ) : (
                        <p className="mt-1 text-caption text-text-secondary">{t('dispatch.panel.noAddress')}</p>
                    )}
                </section>

                <section className={SECTION}>
                    <p className={LABEL}>{t('dispatch.panel.contact')}</p>
                    <div className="mt-1 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                            <p className="truncate text-body font-bold text-heading">{customer?.contact_name || t('dispatch.panel.noContact')}</p>
                            <p className="text-caption tabular-nums text-text-secondary">
                                {customer?.phone ? formatPhoneForDisplay(customer.phone) : t('dispatch.panel.noPhone')}
                            </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            {whatsapp && (
                                <a
                                    href={whatsapp} target="_blank" rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-md bg-status-whatsapp-bg px-3 py-1.5 text-caption font-semibold text-status-whatsapp-fg"
                                >
                                    <MessageCircle size={14} aria-hidden="true" />
                                    {t('dispatch.panel.whatsapp')}
                                </a>
                            )}
                            {tel && (
                                <a
                                    href={tel}
                                    className="inline-flex items-center rounded-md border border-border bg-surface-paper px-3 py-1.5 text-caption font-semibold text-heading"
                                >
                                    {t('dispatch.panel.call')}
                                </a>
                            )}
                        </div>
                    </div>
                </section>

                {order.notes && (
                    <section className={SECTION}>
                        <p className={LABEL}>{t('dispatch.panel.notes')}</p>
                        <p className="mt-1 whitespace-pre-wrap text-body text-heading">“{order.notes}”</p>
                    </section>
                )}

                <DispatchGoodsTable key={order.id} items={order.order_items ?? []} />

                <section className={SECTION}>
                    <p className={LABEL}>{t('dispatch.panel.dispatcher')}</p>
                    {order.dispatcher?.full_name ? (
                        <p className="mt-1 text-body font-bold text-heading">{order.dispatcher.full_name}</p>
                    ) : (
                        <p className="mt-1 text-body font-semibold text-status-alert-fg">{t('dispatch.unassigned')}</p>
                    )}
                </section>
            </div>
        </SidePanel>
    );
};
