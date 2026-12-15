import React from 'react';
import { useTranslation } from 'react-i18next';
import { ORDER_STATUS } from '../../../../config/constants';
import { getOrderStatusTone, STATUS_TONE_CLASSES } from '../../../../config/orderStatusTone';
import type { OrderDTO } from '../../../../services/orderService';
import { Banner } from '../../../components/Banner';
import { Button } from '../../../components/Button';
import { Skeleton } from '../../../components/Skeleton';
import type { DispatchActionId } from '../dispatchActions';
import type { DispatchColumnId } from '../dispatchParams';
import { DispatchCard } from './DispatchCard';

/** Estado de pedido que representa cada columna (fuente de la tonalidad: getOrderStatusTone). */
const COLUMN_STATUS: Record<DispatchColumnId, string> = {
    'por-preparar': ORDER_STATUS.APPROVED,
    'en-preparacion': ORDER_STATUS.IN_PREPARATION,
    entregados: ORDER_STATUS.DELIVERED,
};

export interface DispatchColumnProps {
    column: DispatchColumnId;
    orders: OrderDTO[];
    /** Total REAL filtrado de la columna (no las filas cargadas). */
    count: number;
    isLoading: boolean;
    isLoadingMore: boolean;
    error: unknown;
    /** Hay busqueda/filtros activos: distingue "sin resultados" de "columna vacia". */
    isFiltered: boolean;
    /** Con rango de fechas, Entregados deja de ser "ultimos 7 dias". */
    hasDateRange: boolean;
    selectedId: string;
    canDispatch: boolean;
    canCancel: boolean;
    onOpen: (order: OrderDTO) => void;
    onAction: (action: DispatchActionId, order: OrderDTO) => void;
    onLoadMore: (column: DispatchColumnId) => void;
    onRetry: (column: DispatchColumnId) => void;
    menuPresentation?: 'popover' | 'sheet';
    /** Display de la columna: 'flex' (visible) o 'hidden lg:flex' (pestana inactiva en mobile). */
    className?: string;
}

/** Columna del tablero: encabezado con tono de estado, contador real, tarjetas y "+N mas". Presentacional. */
export const DispatchColumn: React.FC<DispatchColumnProps> = ({
    column, orders, count, isLoading, isLoadingMore, error, isFiltered, hasDateRange, selectedId,
    canDispatch, canCancel, onOpen, onAction, onLoadMore, onRetry, menuPresentation, className = 'flex',
}) => {
    const { t } = useTranslation();
    const tone = STATUS_TONE_CLASSES[getOrderStatusTone(COLUMN_STATUS[column])];
    const remaining = Math.max(0, count - orders.length);
    const hasError = !!error;

    const title = column === 'por-preparar' ? t('dispatch.board.porPreparar.title')
        : column === 'en-preparacion' ? t('dispatch.board.enPreparacion.title')
            : t('dispatch.board.entregados.title');
    const subtitle = column === 'por-preparar' ? t('dispatch.board.porPreparar.subtitle')
        : column === 'en-preparacion' ? t('dispatch.board.enPreparacion.subtitle')
            : hasDateRange ? t('dispatch.board.entregados.subtitleRange') : t('dispatch.board.entregados.subtitle');

    return (
        <section
            data-testid={`dispatch-column-${column}`}
            aria-busy={isLoading}
            className={`min-w-0 flex-col gap-3 rounded-xl bg-surface-soft p-3 ${className}`}
        >
            <header className="flex items-start justify-between gap-2 px-1">
                <div className="min-w-0">
                    <h2 className="font-display text-h3 font-bold leading-tight text-heading">{title}</h2>
                    <p className="text-caption text-text-secondary">{subtitle}</p>
                </div>
                <span
                    data-testid={`dispatch-count-${column}`}
                    aria-label={t('dispatch.board.countLabel', { count })}
                    className={`inline-flex min-w-[1.5rem] items-center justify-center rounded-full px-2 py-0.5 text-[11px] font-bold ${tone.bg} ${tone.fg}`}
                >
                    {count}
                </span>
            </header>

            {isLoading && (
                <div className="flex flex-col gap-3">
                    {[0, 1, 2].map(i => (
                        <div key={i} data-testid="dispatch-card-skeleton" className="flex flex-col gap-2 rounded-lg border border-border bg-surface-paper p-3">
                            <Skeleton className="h-4 w-3/4" />
                            <Skeleton className="h-3 w-1/2" />
                            <Skeleton className="h-3 w-2/3" />
                        </div>
                    ))}
                </div>
            )}

            {!isLoading && hasError && (
                <Banner
                    variant="error"
                    title={t('dispatch.board.columnError')}
                    action={<Button size="sm" variant="secondary" onClick={() => onRetry(column)}>{t('dispatch.board.retry')}</Button>}
                />
            )}

            {!isLoading && !hasError && orders.length === 0 && (
                <p className="px-1 py-4 text-center text-caption text-text-secondary">
                    {isFiltered ? t('dispatch.board.emptyFiltered') : t('dispatch.board.empty')}
                </p>
            )}

            {!isLoading && !hasError && orders.map(order => (
                <DispatchCard
                    key={order.id}
                    order={order}
                    isOpen={order.id === selectedId}
                    canDispatch={canDispatch}
                    canCancel={canCancel}
                    onOpen={onOpen}
                    onAction={onAction}
                    menuPresentation={menuPresentation}
                />
            ))}

            {!isLoading && !hasError && remaining > 0 && (
                <button
                    type="button"
                    disabled={isLoadingMore}
                    onClick={() => onLoadMore(column)}
                    className="rounded-md py-2 text-caption font-semibold text-text-secondary transition-colors hover:text-heading focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-60"
                >
                    {isLoadingMore ? t('dispatch.board.loadingMore') : t('dispatch.board.more', { count: remaining })}
                </button>
            )}
        </section>
    );
};
