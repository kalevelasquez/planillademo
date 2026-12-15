import React from 'react';

export interface OrderFailureItem {
    id: string;
    orderNumber: string;
    reason: React.ReactNode;
}

/** Lista "numero de pedido — motivo" de los pedidos que fallaron en una operacion masiva. */
export const OrderFailureList: React.FC<{ items: OrderFailureItem[] }> = ({ items }) => {
    if (items.length === 0) return null;
    return (
        <ul className="flex flex-col gap-2">
            {items.map(item => (
                <li key={item.id} className="rounded-md border border-error/20 bg-error/10 p-2.5 text-sm text-heading">
                    <span className="font-semibold">{item.orderNumber}</span>
                    <span className="mx-1 text-text-secondary">—</span>
                    <span>{item.reason}</span>
                </li>
            ))}
        </ul>
    );
};
