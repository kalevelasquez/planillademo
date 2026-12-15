import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FilterChips, type FilterChipOption } from '../../../components/FilterChips';
import type { ProductCategory } from '../../../../services/productService';
import { PRODUCT_CAT_DADOS_DE_BAJA } from './productListParams';

export interface CategoryChipsProps {
    categories: ProductCategory[];
    /** Lotes en vigor por category_id (conteo GLOBAL, no depende de busqueda ni pagina). */
    countsByCategory: Record<string, number>;
    /** Lotes en vigor totales ("Todos"). */
    totalCount: number;
    /** `cat` de la URL: '' = Todos, `baja` = Dados de baja, resto = category_id. */
    selected: string;
    onChange: (cat: string) => void;
    /** Resumen cargando o fallido: los conteos muestran un guion (no ceros enganosos), igual que los KPIs. */
    loading?: boolean;
}

const PLACEHOLDER = '—';

/** "Todos" + una chip por categoria + "Dados de baja" (sin conteo: queda fuera de KPIs y conteos). */
export const CategoryChips: React.FC<CategoryChipsProps> = ({ categories, countsByCategory, totalCount, selected, onChange, loading = false }) => {
    const { t } = useTranslation();

    const options = useMemo<FilterChipOption[]>(() => [
        { value: '', label: t('inventory.list.chips.all'), count: loading ? PLACEHOLDER : totalCount },
        ...categories.map(c => ({ value: c.id, label: c.name, count: loading ? PLACEHOLDER : (countsByCategory[c.id] ?? 0) })),
        { value: PRODUCT_CAT_DADOS_DE_BAJA, label: t('inventory.list.chips.baja') },
    ], [categories, countsByCategory, totalCount, loading, t]);

    return <FilterChips options={options} selected={selected} onChange={onChange} ariaLabel={t('inventory.list.chips.label')} />;
};
