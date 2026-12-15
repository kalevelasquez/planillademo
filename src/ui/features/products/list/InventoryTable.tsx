import React from 'react';
import { useTranslation } from 'react-i18next';
import type { Product } from '../../../../services/productService';
import {
    DaysChip, LotActionsMenu, LotMeta, LotProductCell, PriceCell, QualityChip, StockCell,
} from './InventoryRowParts';
import type { LotAction } from './lotMenu';

export interface InventoryListViewProps {
    rows: Product[];
    /** Stock maximo de TODO el inventario (la barra es relativa a el, no a la pagina/filtro). */
    maxStock: number;
    today: Date;
    /** Sin `onAction` no hay menu de fila (usuario sin `inventario.can_edit`). */
    onAction?: (action: LotAction, product: Product) => void;
}

const TH = 'px-md py-sm text-left text-caption font-semibold uppercase tracking-wider text-text-secondary';

/** Tabla de lotes (desktop). */
export const InventoryTable: React.FC<InventoryListViewProps> = ({ rows, maxStock, today, onAction }) => {
    const { t } = useTranslation();
    return (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface-paper shadow-cards">
            <table className="w-full border-collapse text-left">
                <thead>
                    <tr className="border-b border-border bg-surface">
                        <th scope="col" className={TH}>{t('inventory.list.table.product')}</th>
                        <th scope="col" className={TH}>{t('inventory.list.table.stock')}</th>
                        <th scope="col" className={TH}>{t('inventory.list.table.lot')}</th>
                        <th scope="col" className={TH}>{t('inventory.list.table.quality')}</th>
                        <th scope="col" className={TH}>{t('inventory.list.table.days')}</th>
                        <th scope="col" className={`${TH} text-right`}>{t('inventory.list.table.price')}</th>
                        {onAction && <th scope="col" className={`${TH} text-right`}>{t('inventory.list.table.actions')}</th>}
                    </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                    {rows.map(p => (
                        <tr key={p.id} className={p.status === 'unavailable' ? 'bg-error/[0.02] opacity-75' : 'hover:bg-surface/50'}>
                            <td className="px-md py-sm"><LotProductCell product={p} /></td>
                            <td className="px-md py-sm"><StockCell qty={p.available_quantity} maxStock={maxStock} unavailable={p.status === 'unavailable'} /></td>
                            <td className="px-md py-sm"><LotMeta product={p} /></td>
                            <td className="px-md py-sm"><QualityChip quality={p.quality} caliber={p.caliber} /></td>
                            <td className="px-md py-sm"><DaysChip entryDate={p.entry_date} today={today} /></td>
                            <td className="px-md py-sm text-right"><PriceCell price={p.price} /></td>
                            {onAction && (
                                <td className="px-md py-sm text-right"><LotActionsMenu product={p} onSelect={onAction} /></td>
                            )}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};
