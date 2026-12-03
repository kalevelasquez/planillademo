import React, { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { CheckCircle2, Globe, Loader2, MessageCircle, RefreshCw, StickyNote, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { orderService, WebOrderError } from '../../../services/orderService';
import type { PendingWebOrder } from '../../../services/orderService';
import { useOrderApproval } from '../../../hooks/useCanApproveOrders';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/PageHeader';
import { useWebOrderDecision } from './components/useWebOrderDecision';
import { ChannelChip } from './components/ChannelChip';
import { isGuestWhatsAppCustomer } from './webOrderRules';
import { formatPhoneForDisplay } from '../../../utils/phoneUtils';

const fmtMoney = (v: number) => `$${Number(v ?? 0).toFixed(2)}`;

const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return isNaN(d.getTime())
        ? '—'
        : `${d.toLocaleDateString('es-SV', { year: 'numeric', month: 'short', day: 'numeric' })} ${d.toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' })}`;
};

const InboxContent: React.FC = () => {
    const { t } = useTranslation();
    const [orders, setOrders] = useState<PendingWebOrder[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setIsLoading(true);
        setError(null);
        try {
            setOrders(await orderService.listPendingWebOrders());
        } catch (e) {
            const key = e instanceof WebOrderError ? e.i18nKey : 'orders.web.errors.generic';
            setError(t(key as ParseKeys));
        } finally {
            setIsLoading(false);
        }
    }, [t]);

    useEffect(() => { load(); }, [load]);

    const { requestApprove, requestReject, modal, busy } = useWebOrderDecision(load);

    return (
        <div className="flex flex-col gap-lg animate-in fade-in duration-300 pb-24 md:pb-0 max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 mt-md">
            <PageHeader icon={Globe} title={t('orders.web.inbox')} description={t('orders.web.inboxDesc')} className="mb-0 pb-md" />

            {error && (
                <div role="alert" className="p-sm bg-error/10 border border-error/20 rounded-md text-error text-caption font-medium flex items-center justify-between gap-md">
                    <span>{error}</span>
                    <Button variant="outline-secondary" size="sm" onClick={load}>{t('orders.web.retry')}</Button>
                </div>
            )}

            {isLoading && orders.length === 0 && !error ? (
                <div role="status" className="flex items-center justify-center gap-3 p-xl text-text-secondary">
                    <Loader2 size={20} className="animate-spin" />
                    <span>{t('orders.web.loading')}</span>
                </div>
            ) : !error && orders.length === 0 ? (
                <div className="p-xl text-center text-text-secondary bg-white rounded-lg border border-border">
                    {t('orders.web.empty')}
                </div>
            ) : (
                <div className="flex flex-col gap-md">
                    {orders.map(order => (
                        <article key={order.id} className="bg-white rounded-lg shadow-cards border border-border p-md flex flex-col gap-md">
                            <header className="flex flex-wrap items-start justify-between gap-sm">
                                <div className="flex flex-col gap-1">
                                    <span className="font-display font-bold text-heading text-lg" translate="no">{order.orderNumber}</span>
                                    <ChannelChip channel={order.channel} />
                                    <span className="text-caption text-text-secondary">{fmtDate(order.createdAt)}</span>
                                </div>
                                <span className="font-display font-bold text-primary text-xl">{fmtMoney(order.totalAmount)}</span>
                            </header>

                            {isGuestWhatsAppCustomer(order.customer) && (
                                <div role="note" className="flex items-start gap-2 rounded-md border border-success/30 bg-success/10 p-2 text-caption font-semibold text-success">
                                    <MessageCircle size={14} className="mt-0.5 shrink-0" />
                                    <p>{t('orders.web.confirmByWhatsApp')}</p>
                                </div>
                            )}

                            <div className="bg-surface rounded-md p-sm border border-border text-caption flex flex-col gap-xs">
                                <div className="flex justify-between gap-sm"><span className="text-text-secondary font-medium">{t('orders.web.customer')}</span><span className="font-bold text-heading">{order.customer.businessName}</span></div>
                                {order.customer.name && order.customer.name !== order.customer.businessName && (
                                    <div className="flex justify-between gap-sm"><span className="text-text-secondary font-medium">{t('orders.web.contact')}</span><span>{order.customer.name}</span></div>
                                )}
                                {order.customer.phone && <div className="text-text-secondary">{formatPhoneForDisplay(order.customer.phone)}</div>}
                                {order.customer.email && <div className="text-text-secondary">{order.customer.email}</div>}
                                {order.customer.address && (
                                    <div className="text-text-secondary">{[order.customer.address, order.customer.municipality, order.customer.department].filter(Boolean).join(', ')}</div>
                                )}
                            </div>

                            {order.notes && (
                                <div className="bg-amber-50/50 border border-amber-100 rounded-md p-2 flex items-start gap-2">
                                    <StickyNote size={14} className="text-amber-600 shrink-0 mt-0.5" />
                                    <p className="text-caption text-amber-900 italic"><span className="sr-only">{t('orders.web.notes')}: </span>{order.notes}</p>
                                </div>
                            )}

                            <ul className="flex flex-col divide-y divide-border/60 text-body">
                                {order.items.map(item => {
                                    const short = item.availableQuantity < item.quantity;
                                    return (
                                        <li key={item.id} className="py-2 flex flex-wrap items-center justify-between gap-sm">
                                            <span className="font-medium text-heading">
                                                {item.name}
                                                {item.caliber ? ` · ${item.caliber}` : ''}
                                                {item.quality ? ` · ${item.quality}` : ''}
                                                {item.lot ? ` · ${t('orders.web.lot')} ${item.lot}` : ''}
                                            </span>
                                            <span className="text-caption text-text-secondary">
                                                {item.quantity} × {fmtMoney(item.unitPrice)} = <strong className="text-heading">{fmtMoney(item.totalPrice)}</strong>
                                                <span className={short ? 'ml-2 text-error font-bold' : 'ml-2'}>
                                                    ({t('orders.web.available')}: {item.availableQuantity})
                                                </span>
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>

                            <footer className="flex justify-end gap-sm pt-sm border-t border-border">
                                <Button variant="outline-danger" size="sm" disabled={busy} onClick={() => requestReject({ id: order.id, orderNumber: order.orderNumber })} className="flex items-center gap-1.5">
                                    <XCircle size={14} />{t('orders.web.reject')}
                                </Button>
                                <Button variant="primary" size="sm" disabled={busy} onClick={() => requestApprove({ id: order.id, orderNumber: order.orderNumber })} className="flex items-center gap-1.5">
                                    <CheckCircle2 size={14} />{t('orders.web.approve')}
                                </Button>
                            </footer>
                        </article>
                    ))}
                </div>
            )}

            <div className="flex justify-end">
                <Button variant="outline-secondary" size="sm" onClick={load} disabled={isLoading} className="flex items-center gap-1.5">
                    <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />{t('orders.web.refresh')}
                </Button>
            </div>

            {modal}
        </div>
    );
};

/** Bandeja de pedidos web pendientes. Solo accesible con `pedidos.can_approve` (guard de UI; el RPC lo exige igual). */
export const WebOrdersInbox: React.FC = () => {
    const { canApprove, isLoading } = useOrderApproval();
    if (isLoading) {
        return <div role="status" className="flex items-center justify-center p-xl"><Loader2 size={24} className="animate-spin text-primary" /></div>;
    }
    if (!canApprove) return <Navigate to="/pedidos" replace />;
    return <InboxContent />;
};
