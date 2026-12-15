import React from 'react';
import { useTranslation } from 'react-i18next';
import { Package } from 'lucide-react';
import { useMediaQuery } from '../../../../hooks/useMediaQuery';
import { Pagination } from '../../../components/Pagination';
import { Skeleton } from '../../../components/Skeleton';
import { InventoryTable, type InventoryListViewProps } from './InventoryTable';
import { InventoryCards } from './InventoryCards';

export interface InventoryListProps extends InventoryListViewProps {
    loading: boolean;
    totalCount: number;
    page: number;
    pageSize: number;
    onPageChange: (page: number) => void;
}

/**
 * Lista de lotes: tabla en desktop (>= 1024px) O tarjetas en movil (nunca ambas en el DOM),
 * con skeleton al cargar, estado vacio y paginacion.
 */
export const InventoryList: React.FC<InventoryListProps> = ({
    rows, maxStock, today, onAction, loading, totalCount, page, pageSize, onPageChange,
}) => {
    const { t } = useTranslation();
    const isDesktop = useMediaQuery('(min-width: 1024px)');
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

    if (loading && rows.length === 0) {
        return (
            <div role="status" aria-busy="true" aria-label={t('inventory.list.loading')} className="flex flex-col gap-2 rounded-lg border border-border bg-surface-paper p-md">
                {[1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-14 w-full" />)}
            </div>
        );
    }

    if (rows.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center rounded-lg border border-border bg-surface-paper p-xl text-center">
                <Package size={40} className="mb-sm text-text-secondary/30" aria-hidden="true" />
                <h3 className="text-h3 text-heading">{t('inventory.list.empty.title')}</h3>
                <p className="mt-xs text-body text-text-secondary">{t('inventory.list.empty.description')}</p>
            </div>
        );
    }

    const View = isDesktop ? InventoryTable : InventoryCards;
    return (
        <div className="flex flex-col gap-3">
            <View rows={rows} maxStock={maxStock} today={today} onAction={onAction} />
            {totalPages > 1 && (
                <Pagination currentPage={page} totalPages={totalPages} totalItems={totalCount} pageSize={pageSize} onPageChange={onPageChange} />
            )}
        </div>
    );
};
