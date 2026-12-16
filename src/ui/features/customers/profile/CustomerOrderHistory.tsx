import React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Copy, Eye, FileText } from 'lucide-react';
import type { OrderDTO } from '../../../../services/orderService';
import { formatMoney } from '../../../../utils/numberFormat';
import { useMediaQuery } from '../../../../hooks/useMediaQuery';
import { Pagination } from '../../../components/Pagination';
import { RowActionsMenu, type MenuItem } from '../../../components/RowActionsMenu';
import { StatusBadge } from '../../../components/StatusBadge';
import { ConfirmModal } from '../../../components/ConfirmModal';
import { PDFPreviewModal } from '../../../components/orders/PDFPreviewModal';
import { useOrderActions } from '../../orders/hooks/useOrderActions';
import { summarizeLines } from './orderLineSummary';
import { formatSvShortDate } from './profileFormat';

interface CustomerOrderHistoryProps {
    orders: OrderDTO[];
    /** Total de pedidos del cliente (count exacto del servidor). */
    total: number;
    page: number;
    pageSize?: number;
    onPageChange: (page: number) => void;
}

/** Historial de pedidos del perfil (ACP-07/08). Sin control de pedido recurrente (diferido a R5b). */
export const CustomerOrderHistory: React.FC<CustomerOrderHistoryProps> = ({ orders, total, page, pageSize = 10, onPageChange }) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;
    const navigate = useNavigate();
    const isDesktop = useMediaQuery('(min-width: 1024px)');
    const {
        fetchingDetailId, pdfState, pdfBlobUrl, pdfOrderNum, pdfCustomerName,
        handleViewOrder, handleClosePDF, handleDuplicateOrder, confirmModal, closeConfirmModal,
    } = useOrderActions();

    const items: MenuItem[] = [
        { id: 'reorder', label: t('customerProfile.history.reorder'), icon: <Copy size={14} /> },
        { id: 'detail', label: t('customerProfile.history.viewDetail'), icon: <Eye size={14} /> },
        { id: 'pdf', label: t('customerProfile.history.viewPdf'), icon: <FileText size={14} /> },
    ];

    const onSelect = (order: OrderDTO, id: string) => {
        if (id === 'reorder') handleDuplicateOrder(order, () => navigate('/resumen-pedido'));
        else if (id === 'detail') navigate(`/pedidos/${order.id}`);
        else if (id === 'pdf') handleViewOrder(order);
    };

    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return (
        <div className="flex flex-col gap-md">
            <p className="text-caption text-text-secondary">{t('customerProfile.history.count', { count: total })}</p>

            {orders.length === 0 ? (
                <div className="text-center py-lg bg-surface/50 rounded-lg border border-dashed border-border text-text-secondary">
                    {t('customerProfile.history.empty')}
                </div>
            ) : (
                <ul className="flex flex-col divide-y divide-border border border-border rounded-xl bg-white">
                    {orders.map((order) => {
                        const summary = summarizeLines(order.order_items ?? []);
                        return (
                            <li
                                key={order.id}
                                role="link"
                                tabIndex={0}
                                className="p-md flex items-center justify-between gap-md hover:bg-surface/50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30"
                                onClick={() => navigate(`/pedidos/${order.id}`)}
                                onKeyDown={(e) => {
                                    // Solo teclas sobre la propia fila (no las del menu de acciones anidado).
                                    if (e.target !== e.currentTarget) return;
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        navigate(`/pedidos/${order.id}`);
                                    }
                                }}
                            >
                                <div className="flex flex-col min-w-0 gap-0.5">
                                    <span className="text-heading font-semibold truncate">{order.order_number}</span>
                                    <span className="text-caption text-text-secondary">{formatSvShortDate(order.created_at, lang, true)}</span>
                                    {order.notes && <span className="text-caption text-text-secondary italic truncate">{order.notes}</span>}
                                    <span className="text-caption text-text-secondary">
                                        {t('customerProfile.history.summary', { products: summary.products, boxes: summary.boxes })}
                                    </span>
                                </div>
                                <div className="flex items-center gap-md shrink-0">
                                    <div className="flex flex-col items-end gap-1">
                                        <span className="font-display font-bold text-heading">{formatMoney(Number(order.total_amount), lang)}</span>
                                        <StatusBadge status={order.status} />
                                    </div>
                                    <div onClick={(e) => e.stopPropagation()}>
                                        <RowActionsMenu
                                            items={items}
                                            onSelect={(id) => onSelect(order, id)}
                                            triggerLabel={t('customerProfile.history.rowMenu')}
                                            presentation={isDesktop ? 'popover' : 'sheet'}
                                        />
                                    </div>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}

            {total > pageSize && (
                <Pagination currentPage={page} totalPages={totalPages} totalItems={total} pageSize={pageSize} onPageChange={onPageChange} />
            )}

            {pdfState === 'previewing' && pdfBlobUrl && (
                <PDFPreviewModal
                    blobUrl={pdfBlobUrl}
                    orderNumber={pdfOrderNum || ''}
                    customerName={pdfCustomerName || undefined}
                    onClose={handleClosePDF}
                />
            )}
            <ConfirmModal
                isOpen={confirmModal.isOpen}
                onClose={closeConfirmModal}
                onConfirm={confirmModal.onConfirm}
                title={confirmModal.title}
                message={confirmModal.message}
                confirmLabel={confirmModal.confirmLabel}
                variant={confirmModal.variant}
                Icon={confirmModal.Icon}
                isLoading={fetchingDetailId !== null}
            />
        </div>
    );
};
