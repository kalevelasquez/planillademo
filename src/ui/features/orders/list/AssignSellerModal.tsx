import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { toWebOrderError } from '../../../../services/orderService';
import { Button } from '../../../components/Button';
import { OrderFailureList } from './OrderFailureList';
import { useAssignSeller } from './useAssignSeller';
import type { SellerOption } from './useSellerOptions';

export interface AssignSellerModalProps {
    /** Pedidos a asignar (uno desde el menu de fila, varios desde la barra masiva). Vacio = modal cerrado. */
    orders: { id: string; order_number: string }[];
    sellers: SellerOption[];
    onClose: () => void;
    /** Tras la llamada exitosa: el contenedor refresca lista + conteos + badges y limpia la seleccion. */
    onFinished?: () => void | Promise<void>;
}

const AssignSellerDialog: React.FC<AssignSellerModalProps> = ({ orders, sellers, onClose, onFinished }) => {
    const { t } = useTranslation();
    const [sellerId, setSellerId] = useState('');
    const { run, isRunning, summary, error } = useAssignSeller({ onFinished });

    const numberById = new Map(orders.map(o => [o.id, o.order_number]));
    const failures = (summary?.failed ?? []).map(f => ({
        id: f.id,
        orderNumber: f.orderNumber ?? numberById.get(f.id) ?? f.id,
        // WA001 en asignacion = estado no asignable (Borrador/Entregado/Cancelado), no "ya aprobado o rechazado".
        reason: f.code === 'WA001'
            ? t('orders.list.assign.invalidStatus')
            : t(toWebOrderError({ code: f.code }).i18nKey as ParseKeys),
    }));

    return createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="assign-seller-title"
                className="flex max-h-[85vh] w-full max-w-[28rem] flex-col gap-4 overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
            >
                <h2 id="assign-seller-title" className="text-lg font-bold text-heading">{t('orders.list.assign.title')}</h2>

                {summary ? (
                    <>
                        <p className="text-sm font-semibold text-heading">
                            {t('orders.list.assign.summary', { succeeded: summary.succeeded, failed: summary.failed.length })}
                        </p>
                        <OrderFailureList items={failures} />
                        <div className="flex justify-end">
                            <Button variant="primary" onClick={onClose}>{t('orders.list.assign.close')}</Button>
                        </div>
                    </>
                ) : (
                    <>
                        <p className="text-sm text-text-secondary">
                            {t('orders.list.assign.target', { count: orders.length, number: orders[0]?.order_number })}
                        </p>
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="assign-seller-select" className="text-sm font-semibold text-heading">
                                {t('orders.list.assign.seller')}
                            </label>
                            <select
                                id="assign-seller-select"
                                value={sellerId}
                                onChange={e => setSellerId(e.target.value)}
                                disabled={isRunning}
                                className="h-10 rounded-md border border-border bg-white px-3 text-sm text-heading disabled:opacity-60"
                            >
                                <option value="">{t('orders.list.assign.placeholder')}</option>
                                {sellers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                            </select>
                            {sellers.length === 0 && (
                                <p className="text-xs text-text-secondary">{t('orders.list.assign.noSellers')}</p>
                            )}
                        </div>
                        {error && (
                            <p role="alert" className="rounded-md border border-error/20 bg-error/10 p-2.5 text-sm font-medium text-error">
                                {t(error.i18nKey as ParseKeys)}
                            </p>
                        )}
                        <div className="flex justify-end gap-2">
                            <Button variant="ghost" onClick={onClose} disabled={isRunning}>{t('orders.list.assign.cancel')}</Button>
                            <Button
                                variant="primary"
                                disabled={!sellerId || isRunning}
                                onClick={() => { void run(orders.map(o => o.id), sellerId); }}
                            >
                                {isRunning ? t('orders.list.assign.assigning') : t('orders.list.assign.confirm')}
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </div>,
        document.body
    );
};

/** Asignar vendedor (R2b): selector de vendedores asignables + resultado por pedido en el mismo modal. */
export const AssignSellerModal: React.FC<AssignSellerModalProps> = props =>
    props.orders.length === 0 ? null : <AssignSellerDialog {...props} />;
