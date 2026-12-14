import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { X, Link2 } from 'lucide-react';
import { Button } from '../../../components/Button';
import { useToast } from '../../../../context/ToastContext';
import {
    customerService,
    CustomerLinkError,
    InvalidCustomerEmailError,
    type Customer,
    type CustomerLinkPreview,
} from '../../../../services/customerService';

interface LinkStoreAccountModalProps {
    customer: Customer | null;
    isOpen: boolean;
    onClose: () => void;
    /** Se llama tras vincular con exito (antes de cerrar). */
    onLinked: () => void;
}

/** Vinculo manual en 2 pasos: email -> vista previa de la cuenta -> confirmar (solo admin/supervisor). */
export const LinkStoreAccountModal: React.FC<LinkStoreAccountModalProps> = ({ customer, isOpen, onClose, onLinked }) => {
    if (!isOpen || !customer) return null;
    // key: cada apertura monta un estado limpio (email precargado, sin vista previa).
    // Portal: el boton vive dentro de una fila de tabla/card; un ancestro con transform/overflow
    // atrapa el `fixed` y el modal se ve colapsado. En document.body siempre cubre la pantalla.
    return createPortal(
        <ModalBody key={customer.id} customer={customer} onClose={onClose} onLinked={onLinked} />,
        document.body,
    );
};

const ModalBody: React.FC<{ customer: Customer; onClose: () => void; onLinked: () => void }> = ({ customer, onClose, onLinked }) => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const [email, setEmail] = useState(customer.email ?? '');
    const [preview, setPreview] = useState<CustomerLinkPreview | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const messageFor = (err: unknown): string => {
        if (err instanceof InvalidCustomerEmailError) return t('customers.error_email_invalid');
        if (err instanceof CustomerLinkError) return t(err.i18nKey as never);
        return t('customers.link.errors.unknown');
    };

    const handleSearch = async () => {
        setBusy(true);
        setError(null);
        try {
            setPreview(await customerService.previewLink(customer.id, email));
        } catch (err) {
            setPreview(null);
            setError(messageFor(err));
        } finally {
            setBusy(false);
        }
    };

    const handleConfirm = async () => {
        setBusy(true);
        setError(null);
        try {
            await customerService.linkStoreAccount(customer.id, email);
            showToast(t('customers.link.success'), 'success');
            onLinked();
            onClose();
        } catch (err) {
            setError(messageFor(err));
        } finally {
            setBusy(false);
        }
    };

    const blocker = !preview
        ? null
        : !preview.accountFound
            ? t('customers.link.no_account')
            : !preview.accountConfirmed
                ? t('customers.link.not_confirmed')
                : preview.accountIsStaff
                    ? t('customers.link.is_staff')
                    : preview.accountAlreadyLinked
                        ? t('customers.link.already_linked')
                        : null;
    const canConfirm = preview !== null && blocker === null;

    return (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-6 bg-slate-900/40 backdrop-blur-md">
            <div role="dialog" aria-label={t('customers.link.modal_title')} className="bg-white rounded-2xl shadow-xl w-full max-w-[28rem] border border-border relative">
                <button onClick={onClose} disabled={busy} aria-label={t('customers.link.cancel')} className="absolute top-4 right-4 p-2 text-text-secondary hover:bg-surface rounded-full">
                    <X size={18} />
                </button>
                <div className="p-6 flex flex-col gap-md">
                    <div className="flex items-center gap-2 text-heading pr-10">
                        <Link2 size={20} />
                        <h3 className="text-h3 font-display">{t('customers.link.modal_title')}</h3>
                    </div>
                    <p className="text-body text-text-secondary">{t('customers.link.modal_intro', { name: customer.business_name })}</p>

                    <div className="flex flex-col gap-1">
                        <label htmlFor="link-account-email" className="text-[10px] font-bold uppercase text-text-secondary">
                            {t('customers.link.email_label')}
                        </label>
                        <input
                            id="link-account-email"
                            type="email"
                            value={email}
                            onChange={(e) => { setEmail(e.target.value); setPreview(null); setError(null); }}
                            className="w-full bg-surface border border-border rounded-md p-2 text-body text-heading focus:outline-none focus:border-primary"
                        />
                    </div>

                    {preview && canConfirm && (
                        <div className="rounded-md bg-success/10 text-success p-3 text-body flex flex-col gap-1">
                            <span>{t('customers.link.orders_exposed', { orders: preview.ordersToExpose })}</span>
                            {preview.storeOrdersToMove > 0 && (
                                <span>{t('customers.link.store_orders_to_move', { orders: preview.storeOrdersToMove })}</span>
                            )}
                        </div>
                    )}
                    {blocker && <p role="alert" className="rounded-md bg-error/10 text-error p-3 text-body">{blocker}</p>}
                    {error && <p role="alert" className="rounded-md bg-error/10 text-error p-3 text-body">{error}</p>}

                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="ghost" onClick={onClose} disabled={busy}>{t('customers.link.cancel')}</Button>
                        {canConfirm ? (
                            <Button onClick={handleConfirm} isLoading={busy}>{t('customers.link.confirm')}</Button>
                        ) : (
                            <Button onClick={handleSearch} isLoading={busy} disabled={email.trim() === ''}>{t('customers.link.search')}</Button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};
