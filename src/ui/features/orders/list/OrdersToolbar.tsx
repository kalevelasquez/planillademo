import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import type { OrderChannelFilter, OrderListParams } from './orderListParams';
import type { SellerOption } from './useSellerOptions';

export const SEARCH_DEBOUNCE_MS = 300;

export interface OrdersToolbarProps {
    params: OrderListParams;
    sellers: SellerOption[];
    /** Parche sobre los params de la URL (el contenedor fusiona y serializa). */
    onChange: (patch: Partial<OrderListParams>) => void;
    onClear: () => void;
}

const FIELD =
    'h-9 rounded-md border border-border bg-white px-2.5 text-sm text-heading focus:outline-none focus:ring-2 focus:ring-primary/30';

export const OrdersToolbar: React.FC<OrdersToolbarProps> = ({ params, sellers, onChange, onClear }) => {
    const { t } = useTranslation();
    // Borrador local del buscador; vale solo mientras `base` coincide con `q` de la URL
    // (asi un cambio externo, p. ej. "Limpiar filtros", lo reemplaza sin useEffect+setState).
    const [draft, setDraft] = useState<{ base: string; value: string } | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const search = draft && draft.base === params.q ? draft.value : params.q;

    const cancelTimer = () => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = null;
    };

    const onSearch = (value: string) => {
        setDraft({ base: params.q, value });
        cancelTimer();
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            onChange({ q: value, page: 1 });
        }, SEARCH_DEBOUNCE_MS);
    };

    const hasFilters = !!(params.q || params.canal !== 'todos' || params.desde || params.hasta || params.vendedor);

    return (
        <div className="flex flex-wrap items-end gap-2">
            <div className="relative min-w-[14rem] flex-1">
                <Search size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                <input
                    type="search"
                    value={search}
                    onChange={e => onSearch(e.target.value)}
                    placeholder={t('orders.list.filters.search')}
                    aria-label={t('orders.list.filters.search')}
                    className={`${FIELD} w-full pl-8`}
                />
            </div>
            <select
                aria-label={t('orders.list.filters.channel')}
                value={params.canal}
                onChange={e => onChange({ canal: e.target.value as OrderChannelFilter, page: 1 })}
                className={FIELD}
            >
                <option value="todos">{t('orders.list.filters.channelAll')}</option>
                <option value="web">{t('orders.list.channel.web')}</option>
                <option value="whatsapp">{t('orders.list.channel.whatsapp')}</option>
            </select>
            <input
                type="date"
                aria-label={t('orders.list.filters.dateFrom')}
                value={params.desde}
                onChange={e => onChange({ desde: e.target.value, page: 1 })}
                className={FIELD}
            />
            <input
                type="date"
                aria-label={t('orders.list.filters.dateTo')}
                value={params.hasta}
                onChange={e => onChange({ hasta: e.target.value, page: 1 })}
                className={FIELD}
            />
            <select
                aria-label={t('orders.list.filters.seller')}
                value={params.vendedor}
                onChange={e => onChange({ vendedor: e.target.value, page: 1 })}
                className={FIELD}
            >
                <option value="">{t('orders.list.filters.sellerAll')}</option>
                <option value="none">{t('orders.list.unassigned')}</option>
                {sellers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {hasFilters && (
                <button
                    type="button"
                    onClick={() => { cancelTimer(); setDraft(null); onClear(); }}
                    className="h-9 rounded-md px-2.5 text-sm font-semibold text-primary hover:bg-surface focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                    {t('orders.list.filters.clear')}
                </button>
            )}
        </div>
    );
};
