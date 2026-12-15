import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Package } from 'lucide-react';
import type { OrderItemDetail } from '../../../../services/orderService';
import { Checkbox } from '../../../components/Checkbox';

export interface DispatchGoodsTableProps {
    items: OrderItemDetail[];
}

/**
 * Mercaderia a despachar: ayuda visual para marcar lo que ya se cargo. El conjunto de "cargado" vive SOLO
 * en estado local (nunca se persiste, sin red, no bloquea ninguna accion); el contenedor lo reinicia
 * montando la tabla con `key={order.id}`.
 */
export const DispatchGoodsTable: React.FC<DispatchGoodsTableProps> = ({ items }) => {
    const { t } = useTranslation();
    const [loaded, setLoaded] = useState<ReadonlySet<string>>(new Set());

    const toggle = (id: string, checked: boolean) =>
        setLoaded(prev => {
            const next = new Set(prev);
            if (checked) next.add(id); else next.delete(id);
            return next;
        });

    return (
        <section aria-label={t('dispatch.panel.goods')}>
            <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-h3 font-bold text-heading">{t('dispatch.panel.goods')}</h3>
                <span className="text-caption text-text-secondary">
                    {t('dispatch.panel.loaded', { loaded: loaded.size, total: items.length })}
                </span>
            </div>
            {items.length > 0 && (
                <table className="mt-2 w-full text-left">
                    <thead>
                        <tr className="border-b border-border text-[10px] font-bold uppercase tracking-wider text-text-secondary">
                            <th className="w-8 py-2" />
                            <th className="py-2">{t('dispatch.panel.colProduct')}</th>
                            <th className="py-2">{t('dispatch.panel.colLot')}</th>
                            <th className="py-2 text-right">{t('dispatch.panel.colBoxes')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map(item => {
                            const product = item.products;
                            const name = product?.name ?? '';
                            const detail = [product?.caliber, product?.quality].filter(Boolean).join(' · ');
                            return (
                                <tr key={item.id} className="border-b border-border/60 align-middle">
                                    <td className="py-2 pr-2">
                                        <Checkbox
                                            checked={loaded.has(item.id)}
                                            onChange={checked => toggle(item.id, checked)}
                                            aria-label={t('dispatch.panel.markLoaded', { name })}
                                        />
                                    </td>
                                    <td className="py-2 pr-2">
                                        <div className="flex items-center gap-2">
                                            {product?.image_url ? (
                                                <img src={product.image_url} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" />
                                            ) : (
                                                <span
                                                    data-testid="goods-photo-placeholder"
                                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface text-text-secondary"
                                                >
                                                    <Package size={16} aria-hidden="true" />
                                                </span>
                                            )}
                                            <span className="text-body font-bold text-heading">{name}</span>
                                        </div>
                                    </td>
                                    <td className="py-2 pr-2 text-caption text-text-secondary">
                                        {product?.shipment_number && <div className="font-mono text-heading">{product.shipment_number}</div>}
                                        {detail && <div>{detail}</div>}
                                    </td>
                                    <td className="py-2 text-right font-display text-h3 font-bold text-heading">{item.quantity}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
        </section>
    );
};
