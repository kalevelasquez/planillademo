import React from 'react';
import { useTranslation } from 'react-i18next';
import { StatCard } from '../../../components/StatCard';
import { AGED_LOT_DAYS, LOW_STOCK_THRESHOLD } from '../../../../config/constants';
import type { InventoryKpis as InventoryKpisValue } from './inventorySummary';
import { formatInt, formatMoney } from '../../../../utils/numberFormat';

export interface InventoryKpisProps {
    kpis: InventoryKpisValue;
    /** Mientras carga el resumen se muestra un guion (no ceros que parpadean). */
    loading?: boolean;
}

const PLACEHOLDER = '—';

/** 4 KPIs del inventario COMPLETO (independientes de filtros, pagina y orden). */
export const InventoryKpis: React.FC<InventoryKpisProps> = ({ kpis, loading = false }) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;
    const show = (v: string) => (loading ? PLACEHOLDER : v);

    return (
        <div role="region" aria-label={t('inventory.list.kpi.groupLabel')} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
                label={t('inventory.list.kpi.stockTotal')}
                value={show(formatInt(kpis.stockTotal, lang))}
                hint={t('inventory.list.kpi.stockTotalHint')}
            />
            <StatCard
                label={t('inventory.list.kpi.value')}
                value={show(formatMoney(kpis.value, lang))}
                hint={t('inventory.list.kpi.valueHint')}
            />
            <StatCard
                label={t('inventory.list.kpi.lowStock')}
                value={show(formatInt(kpis.lowStock, lang))}
                hint={t('inventory.list.kpi.lowStockHint', { threshold: LOW_STOCK_THRESHOLD })}
                tone={!loading && kpis.lowStock > 0 ? 'alert' : 'neutral'}
            />
            <StatCard
                label={t('inventory.list.kpi.aged', { days: AGED_LOT_DAYS })}
                value={show(formatInt(kpis.aged, lang))}
                hint={t('inventory.list.kpi.agedHint')}
            />
        </div>
    );
};
