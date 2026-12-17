import React from 'react';
import { useTranslation } from 'react-i18next';
import { AGED_LOT_DAYS } from '../../../../config/constants';
import { isLowStock } from '../../../../utils/stockUtils';
import type { Product } from '../../../../services/productService';
import { ProductImage } from '../../store/components/ProductImage';
import { RowActionsMenu } from '../../../components/RowActionsMenu';
import { daysInStorage, stockBarRatio } from './inventorySummary';
import { buildLotMenuItems, type LotAction } from './lotMenu';
import { formatMoney } from '../../../../utils/numberFormat';

/** Piezas presentacionales compartidas por la tabla (desktop) y las tarjetas (movil). */

/** `unavailable` (dado de baja): queda fuera de los KPIs, asi que no se marca como "Stock bajo" ni en rojo. */
export const StockCell: React.FC<{ qty: number; maxStock: number; unavailable?: boolean }> = ({ qty, maxStock, unavailable = false }) => {
    const { t } = useTranslation();
    const ratio = stockBarRatio(qty, maxStock);
    const low = !unavailable && isLowStock(qty);
    return (
        <div className="flex min-w-[7rem] flex-col gap-1">
            <span className="text-sm font-bold text-heading">{t('inventory.list.row.boxes', { count: qty })}</span>
            <div data-testid="stock-bar" data-ratio={ratio} className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                <div
                    data-testid="stock-bar-fill"
                    className={`h-full rounded-full ${low ? 'bg-error' : 'bg-success'}`}
                    style={{ width: `${Math.round(ratio * 100)}%` }}
                />
            </div>
            {low && <span className="text-[11px] font-semibold text-error">{t('inventory.list.row.lowStock')}</span>}
        </div>
    );
};

export const DaysChip: React.FC<{ entryDate?: string | null; today: Date }> = ({ entryDate, today }) => {
    const { t } = useTranslation();
    const days = daysInStorage(entryDate, today);
    const highlighted = days !== null && days >= AGED_LOT_DAYS;
    return (
        <span
            data-testid="days-chip"
            className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                highlighted ? 'bg-status-alert-bg text-status-alert-fg' : 'bg-surface text-text-secondary'
            }`}
        >
            {days === null ? t('inventory.list.row.daysNA') : t('inventory.list.row.daysValue', { count: days })}
        </span>
    );
};

export const QualityChip: React.FC<{ quality: string; caliber?: string }> = ({ quality, caliber }) => {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col items-start gap-1">
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">{quality}</span>
            {caliber && <span className="text-caption text-text-secondary">{t('inventory.list.row.caliber', { caliber })}</span>}
        </div>
    );
};

export const PriceCell: React.FC<{ price: number }> = ({ price }) => {
    const { t, i18n } = useTranslation();
    return (
        <div className="flex flex-col items-end">
            <span className="font-display text-sm font-bold text-primary">{formatMoney(Number(price) || 0, i18n.language)}</span>
            <span className="text-[11px] text-text-secondary">{t('inventory.list.row.perBox')}</span>
        </div>
    );
};

export const LotProductCell: React.FC<{ product: Product }> = ({ product: p }) => {
    const { t } = useTranslation();
    const category = p.category ?? p.product_categories?.name;
    const muted = p.status === 'unavailable';
    return (
        <div className="flex min-w-0 items-center gap-3">
            <ProductImage src={p.image_url} alt={p.name} className="h-10 w-10 shrink-0 rounded-md" />
            <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                    <span className={`truncate font-bold ${muted ? 'text-text-secondary line-through' : 'text-heading'}`} title={p.name}>{p.name}</span>
                    {muted && (
                        <span className="rounded bg-error/10 px-1.5 py-0.5 text-[10px] font-bold text-error">{t('inventory.list.row.unavailable')}</span>
                    )}
                </div>
                <div className="font-mono text-[11px] text-text-secondary">{p.sku_sintetico || t('inventory.list.row.noCode')}</div>
                <div className="truncate text-caption text-text-secondary">{[p.brand, category].filter(Boolean).join(' · ')}</div>
            </div>
        </div>
    );
};

export const LotMeta: React.FC<{ product: Product }> = ({ product: p }) => {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col">
            <span className="font-mono text-xs font-bold text-primary">{p.shipment_number}</span>
            {p.entry_date && <span className="text-caption text-text-secondary">{t('inventory.list.row.entry', { date: p.entry_date })}</span>}
        </div>
    );
};

export interface LotActionsMenuProps {
    product: Product;
    onSelect: (action: LotAction, product: Product) => void;
    presentation?: 'popover' | 'sheet';
}

export const LotActionsMenu: React.FC<LotActionsMenuProps> = ({ product, onSelect, presentation = 'popover' }) => {
    const { t } = useTranslation();
    return (
        <RowActionsMenu
            items={buildLotMenuItems(product.status, {
                detail: t('inventory.list.menu.detail'),
                adjustStock: t('inventory.list.menu.adjustStock'),
                changePrice: t('inventory.list.menu.changePrice'),
                changePhoto: t('inventory.list.menu.changePhoto'),
                changeUnit: t('inventory.list.menu.changeUnit'),
                darDeBaja: t('inventory.list.menu.darDeBaja'),
                reactivar: t('inventory.list.menu.reactivar'),
            })}
            onSelect={id => onSelect(id as LotAction, product)}
            triggerLabel={t('inventory.list.row.menuLabel', { name: product.name })}
            presentation={presentation}
        />
    );
};
