import React from 'react';
import {
    DaysChip, LotActionsMenu, LotMeta, LotProductCell, PriceCell, QualityChip, StockCell,
} from './InventoryRowParts';
import type { InventoryListViewProps } from './InventoryTable';

/** Tarjetas de lotes (movil): misma informacion que la tabla, menu de fila en modo sheet. */
export const InventoryCards: React.FC<InventoryListViewProps> = ({ rows, maxStock, today, onAction }) => (
    <div className="grid grid-cols-1 gap-3">
        {rows.map(p => (
            <article
                key={p.id}
                className={`flex flex-col gap-3 rounded-lg border border-border bg-surface-paper p-md shadow-cards ${p.status === 'unavailable' ? 'opacity-75' : ''}`}
            >
                <div className="flex items-start justify-between gap-2">
                    <LotProductCell product={p} />
                    {onAction && <LotActionsMenu product={p} onSelect={onAction} presentation="sheet" />}
                </div>
                <StockCell qty={p.available_quantity} maxStock={maxStock} unavailable={p.status === 'unavailable'} />
                <div className="flex items-start justify-between gap-3">
                    <LotMeta product={p} />
                    <QualityChip quality={p.quality} caliber={p.caliber} />
                </div>
                <div className="flex items-center justify-between border-t border-border/50 pt-sm">
                    <DaysChip entryDate={p.entry_date} today={today} />
                    <PriceCell price={p.price} />
                </div>
            </article>
        ))}
    </div>
);
