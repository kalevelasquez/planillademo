import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { Button } from '../../../components/Button';
import type { BulkApproveFailure, BulkApproveResult } from './bulkApprove';

export interface BulkApproveResultModalProps {
    result: BulkApproveResult | null;
    onClose: () => void;
}

const FailureReason: React.FC<{ failure: BulkApproveFailure }> = ({ failure }) => {
    const { t } = useTranslation();
    if (failure.notApprovable) return <span>{t('orders.list.bulk.notApprovable')}</span>;
    return (
        <span>
            {t(failure.error.i18nKey as ParseKeys)}
            {failure.error.serverMessage && <span className="block text-xs text-text-secondary">{failure.error.serverMessage}</span>}
        </span>
    );
};

/** Resumen "N aprobados, M fallidos" con el motivo por pedido (WA002 incluye producto/lote/cantidades). */
export const BulkApproveResultModal: React.FC<BulkApproveResultModalProps> = ({ result, onClose }) => {
    const { t } = useTranslation();
    if (!result) return null;

    return createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="bulk-result-title"
                className="flex max-h-[85vh] w-full max-w-[32rem] flex-col gap-4 overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
            >
                <h2 id="bulk-result-title" className="text-lg font-bold text-heading">{t('orders.list.bulk.resultTitle')}</h2>
                <p className="text-sm font-semibold text-heading">
                    {t('orders.list.bulk.summary', { approved: result.approved.length, failed: result.failed.length })}
                </p>
                {result.aborted && <p className="text-sm text-text-secondary">{t('orders.list.bulk.aborted')}</p>}
                {result.failed.length > 0 && (
                    <ul className="flex flex-col gap-2">
                        {result.failed.map(f => (
                            <li key={f.ref.id} className="rounded-md border border-error/20 bg-error/10 p-2.5 text-sm text-heading">
                                <span className="font-semibold">{f.ref.orderNumber}</span>
                                <span className="mx-1 text-text-secondary">—</span>
                                <FailureReason failure={f} />
                            </li>
                        ))}
                    </ul>
                )}
                <div className="flex justify-end">
                    <Button variant="primary" onClick={onClose}>{t('orders.list.bulk.close')}</Button>
                </div>
            </div>
        </div>,
        document.body
    );
};
