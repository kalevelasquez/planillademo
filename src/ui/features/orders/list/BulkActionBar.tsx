import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/Button';

export interface BulkAction {
    id: string;
    label: string;
    onClick: () => void;
    disabled?: boolean;
    variant?: 'primary' | 'secondary' | 'danger' | 'soft' | 'accent';
}

export interface BulkActionBarProps {
    count: number;
    /** R2b agrega "Asignar vendedor" empujando una entrada aqui, sin tocar el layout. */
    actions: BulkAction[];
    onClear?: () => void;
    isRunning?: boolean;
    progress?: { done: number; total: number } | null;
    onAbort?: () => void;
    /** Texto de "N seleccionados" ya traducido; por defecto el de pedidos (R4b lo reutiliza para clientes). */
    selectedLabel?: string;
}

/** Barra de acciones masivas: movil `fixed bottom-16` (sobre el bottom nav), desktop estatica. */
export const BulkActionBar: React.FC<BulkActionBarProps> = ({ count, actions, onClear, isRunning = false, progress, onAbort, selectedLabel }) => {
    const { t } = useTranslation();
    if (count === 0 && !isRunning) return null;

    return (
        <div
            data-testid="bulk-action-bar"
            className="fixed inset-x-0 bottom-16 z-30 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-white px-4 py-3 shadow-lg md:static md:rounded-lg md:border md:shadow-none"
        >
            <div className="flex flex-col text-sm">
                <span className="font-semibold text-heading">{selectedLabel ?? t('orders.list.bulk.selected', { count })}</span>
                {isRunning && progress && (
                    <span role="status" className="text-text-secondary">
                        {t('orders.list.bulk.progress', { done: progress.done, total: progress.total })}
                    </span>
                )}
            </div>
            <div className="flex items-center gap-2">
                {isRunning && onAbort && (
                    <Button variant="soft" size="sm" onClick={onAbort}>{t('orders.list.bulk.cancel')}</Button>
                )}
                {!isRunning && onClear && (
                    <Button variant="ghost" size="sm" onClick={onClear}>{t('orders.list.bulk.clear')}</Button>
                )}
                {actions.map(action => (
                    <Button
                        key={action.id}
                        size="sm"
                        variant={action.variant ?? 'primary'}
                        disabled={action.disabled || isRunning}
                        onClick={action.onClick}
                    >
                        {action.label}
                    </Button>
                ))}
            </div>
        </div>
    );
};
