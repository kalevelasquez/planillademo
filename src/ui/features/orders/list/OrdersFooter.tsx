import React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatRange } from './orderListParams';

export interface OrdersFooterProps {
    page: number;
    total: number;
    pageSize: number;
    onPageChange: (page: number) => void;
}

const NAV_BTN =
    'inline-flex h-8 items-center gap-1 rounded-md border border-border bg-white px-2.5 text-sm font-semibold text-heading hover:bg-surface focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white';

export const OrdersFooter: React.FC<OrdersFooterProps> = ({ page, total, pageSize, onPageChange }) => {
    const { t } = useTranslation();
    const { from, to } = formatRange(page, pageSize, total);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return (
        <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
            <p className="text-sm text-text-secondary">{t('orders.list.range', { from, to, total })}</p>
            <div className="flex items-center gap-3">
                <span className="text-sm text-text-secondary">{t('orders.list.footer.page', { page, total: totalPages })}</span>
                <button type="button" className={NAV_BTN} disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
                    <ChevronLeft size={16} aria-hidden="true" />
                    {t('orders.list.footer.prev')}
                </button>
                <button type="button" className={NAV_BTN} disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
                    {t('orders.list.footer.next')}
                    <ChevronRight size={16} aria-hidden="true" />
                </button>
            </div>
        </div>
    );
};
