import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { PRODUCT_SORTS, type ProductListParams } from './productListParams';
import type { ProductSort } from '../../../../services/productService';

export const SEARCH_DEBOUNCE_MS = 300;

export interface InventoryToolbarProps {
    q: string;
    orden: ProductSort;
    /** Parche sobre los params de la URL (el contenedor fusiona y serializa). */
    onChange: (patch: Partial<ProductListParams>) => void;
}

const FIELD =
    'h-9 rounded-md border border-border bg-white px-2.5 text-sm text-heading focus:outline-none focus:ring-2 focus:ring-primary/30';

export const InventoryToolbar: React.FC<InventoryToolbarProps> = ({ q, orden, onChange }) => {
    const { t } = useTranslation();
    // Borrador local del buscador; vale solo mientras `base` coincide con `q` de la URL
    // (un cambio externo, p. ej. boton atras, lo reemplaza sin useEffect+setState).
    const [draft, setDraft] = useState<{ base: string; value: string } | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const search = draft && draft.base === q ? draft.value : q;

    useEffect(() => () => {
        if (timerRef.current) clearTimeout(timerRef.current);
    }, []);

    const onSearch = (value: string) => {
        setDraft({ base: q, value });
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            onChange({ q: value, page: 1 });
        }, SEARCH_DEBOUNCE_MS);
    };

    return (
        <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[14rem] flex-1">
                <Search size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                <input
                    type="search"
                    value={search}
                    onChange={e => onSearch(e.target.value)}
                    placeholder={t('inventory.list.search.placeholder')}
                    aria-label={t('inventory.list.search.label')}
                    className={`${FIELD} w-full pl-8`}
                />
            </div>
            <select
                aria-label={t('inventory.list.sort.label')}
                value={orden}
                onChange={e => onChange({ orden: e.target.value as ProductSort, page: 1 })}
                className={FIELD}
            >
                {PRODUCT_SORTS.map(s => <option key={s} value={s}>{t(`inventory.list.sort.${s}`)}</option>)}
            </select>
        </div>
    );
};
