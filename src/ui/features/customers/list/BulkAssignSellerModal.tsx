import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Customer } from '../../../../services/customerService';
import type { Profile } from '../../../../services/tenantService';
import { Button } from '../../../components/Button';
import { runBulkAssign, type BulkAssignResult } from './customerBulkAssign';

interface BulkAssignSellerModalProps {
    isOpen: boolean;
    targets: Pick<Customer, 'id' | 'business_name'>[];
    sellers: Profile[];
    /** Asigna UN cliente (rechaza si falla). */
    assign: (customerId: string, sellerId: string) => Promise<void>;
    /** Cancelar ANTES de asignar. */
    onClose: () => void;
    /** Cerrar desde el resumen: el contenedor refresca lista/conteos y limpia la seleccion. */
    onFinished: (result: BulkAssignResult) => void;
}

type Phase = { name: 'select' } | { name: 'running'; done: number } | { name: 'done'; result: BulkAssignResult };

const Inner: React.FC<Omit<BulkAssignSellerModalProps, 'isOpen'>> = ({ targets, sellers, assign, onClose, onFinished }) => {
    const { t } = useTranslation();
    const [sellerId, setSellerId] = useState('');
    const [phase, setPhase] = useState<Phase>({ name: 'select' });
    const abortRef = useRef(false);

    const start = async () => {
        if (!sellerId) return;
        abortRef.current = false;
        setPhase({ name: 'running', done: 0 });
        const result = await runBulkAssign(targets, sellerId, assign, {
            onProgress: (done) => setPhase({ name: 'running', done }),
            isAborted: () => abortRef.current,
        });
        setPhase({ name: 'done', result });
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-md backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t('customers.list.bulk.title')}>
            <div className="flex w-[95vw] max-w-full flex-col gap-md rounded-lg bg-white p-lg shadow-modals md:w-[460px]" onClick={(e) => e.stopPropagation()}>
                <h2 className="text-h2 text-heading">{t('customers.list.bulk.title')}</h2>

                {phase.name === 'select' && (
                    <>
                        <p className="text-body text-text-secondary">{t('customers.list.bulk.description', { count: targets.length })}</p>
                        <select
                            value={sellerId}
                            onChange={(e) => setSellerId(e.target.value)}
                            aria-label={t('customers.list.bulk.sellerLabel')}
                            className="w-full rounded border border-border bg-surface p-sm text-body text-heading focus:border-primary focus:outline-none"
                        >
                            <option value="">{t('customers.list.bulk.sellerPlaceholder')}</option>
                            {sellers.filter((s) => s.role === 'vendedor').map((s) => (
                                <option key={s.id} value={s.id}>{s.full_name}</option>
                            ))}
                        </select>
                        <div className="flex justify-end gap-sm">
                            <Button variant="ghost" onClick={onClose}>{t('customers.list.bulk.cancel')}</Button>
                            <Button onClick={start} disabled={!sellerId}>{t('customers.list.bulk.confirm')}</Button>
                        </div>
                    </>
                )}

                {phase.name === 'running' && (
                    <>
                        <p role="status" className="text-body text-text-secondary">
                            {t('customers.list.bulk.progress', { done: phase.done, total: targets.length })}
                        </p>
                        <div className="flex justify-end">
                            <Button variant="soft" onClick={() => { abortRef.current = true; }}>{t('customers.list.bulk.stop')}</Button>
                        </div>
                    </>
                )}

                {phase.name === 'done' && (
                    <>
                        <p className="text-body font-semibold text-heading">
                            {phase.result.failed.length === 1
                                ? t('customers.list.bulk.summaryOneFailed', { ok: phase.result.succeeded })
                                : t('customers.list.bulk.summary', { ok: phase.result.succeeded, failed: phase.result.failed.length })}
                        </p>
                        {phase.result.aborted && <p className="text-caption text-text-secondary">{t('customers.list.bulk.aborted')}</p>}
                        {phase.result.failed.length > 0 && (
                            <div className="flex flex-col gap-1">
                                <p className="text-caption font-semibold text-error">{t('customers.list.bulk.failedList')}</p>
                                <ul className="list-disc pl-5 text-body text-text-secondary">
                                    {phase.result.failed.map((f) => <li key={f.id}>{f.name}</li>)}
                                </ul>
                            </div>
                        )}
                        <div className="flex justify-end">
                            <Button onClick={() => onFinished(phase.result)}>{t('customers.list.bulk.close')}</Button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

/** Asignacion de vendedor en grupo (ACL-10): elige vendedor, corre con progreso y resume con los fallos por nombre. */
export const BulkAssignSellerModal: React.FC<BulkAssignSellerModalProps> = ({ isOpen, ...rest }) =>
    isOpen ? <Inner {...rest} /> : null;
