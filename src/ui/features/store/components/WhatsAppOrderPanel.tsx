import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useStoreSessionStore } from '../../../../store/storeSessionStore';
import { useMyAccount } from '../hooks/useMyAccount';
import { useWhatsAppOrder } from '../hooks/useWhatsAppOrder';
import type { CaptchaSlotHandle } from './CaptchaSlot';
import { WhatsAppOrderForm } from './WhatsAppOrderForm';

interface WhatsAppOrderPanelProps {
    /** Numero de la tienda (`503XXXXXXXX`), ya validado por `getStoreWhatsapp`. */
    whatsappNumber: string;
    onClose: () => void;
}

/**
 * Modal "Pedir por WhatsApp" (container). Con sesion de tienda usa la cuenta (RPC con canal
 * `whatsapp`); sin sesion pide nombre, telefono y direccion y pasa por la Edge Function con Turnstile.
 */
export const WhatsAppOrderPanel: React.FC<WhatsAppOrderPanelProps> = ({ whatsappNumber, onClose }) => {
    const { t } = useTranslation();
    const session = useStoreSessionStore((s) => s.session);
    // Hasta conocer la sesion guardada NO se decide invitado/cuenta (evita ver el formulario de invitado un instante).
    const sessionLoading = useStoreSessionStore((s) => s.status) === 'loading';
    const isGuest = !session;
    const myAccount = useMyAccount(!isGuest);
    const captchaRef = useRef<CaptchaSlotHandle>(null);

    const account = myAccount
        ? {
              name: myAccount.contactName,
              address: [myAccount.address, myAccount.municipality, myAccount.department].filter(Boolean).join(', ') || null,
          }
        : null;

    const flow = useWhatsAppOrder({ whatsappNumber, isGuest, account, captchaRef });

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center">
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="whatsapp-order-title"
                className="max-h-[90vh] w-full max-w-[32rem] overflow-y-auto rounded-t-lg bg-surface-paper p-lg shadow-cards sm:rounded-lg"
            >
                <h2 id="whatsapp-order-title" className="mb-md font-display text-2xl">
                    {t('store.whatsapp.title')}
                </h2>
                {sessionLoading ? (
                    <p role="status" className="py-lg text-center text-sm text-ink-muted">
                        {t('store.whatsapp.loading')}
                    </p>
                ) : (
                <WhatsAppOrderForm
                    isGuest={isGuest}
                    account={account}
                    values={flow.values}
                    fieldErrors={flow.fieldErrors}
                    onChange={flow.setField}
                    submitting={flow.submitting}
                    error={flow.error}
                    notice={flow.notice}
                    siteKey={flow.siteKey}
                    captchaRef={captchaRef}
                    onToken={flow.onToken}
                    onExpire={flow.onExpire}
                    onCaptchaError={flow.onCaptchaError}
                    onSubmit={flow.submit}
                    onCancel={onClose}
                />
                )}
            </div>
        </div>
    );
};
