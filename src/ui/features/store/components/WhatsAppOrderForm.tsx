import React, { useId } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ROUTES } from '../../../../config/storePaths';
import { CaptchaSlot, type CaptchaSlotHandle } from './CaptchaSlot';
import { TextField } from './TextField';
import { SECONDARY_LINK_BTN, SUBMIT_BTN } from '../utils/storeStyles';

export interface WhatsAppOrderValues {
    name: string;
    phone: string;
    address: string;
    notes: string;
    /** Honeypot `company_website`. */
    companyWebsite: string;
}

export interface WhatsAppOrderFormProps {
    isGuest: boolean;
    /** Datos de la cuenta (solo lectura) cuando hay sesion. */
    account: { name: string | null; address: string | null } | null;
    values: WhatsAppOrderValues;
    fieldErrors: Partial<Record<'name' | 'phone' | 'address', string>>;
    onChange: (field: keyof WhatsAppOrderValues, value: string) => void;
    submitting: boolean;
    error: string | null;
    notice: string | null;
    /** Site key de Turnstile; vacia => no se monta el widget. */
    siteKey: string;
    captchaRef: React.Ref<CaptchaSlotHandle>;
    onToken: (token: string) => void;
    onExpire: () => void;
    onCaptchaError: () => void;
    onSubmit: (e: React.FormEvent) => void;
    onCancel: () => void;
}

const TEXTAREA =
    'w-full rounded-md border border-border bg-surface-paper p-md outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-secondary';

/** Formulario de "Pedir por WhatsApp". Presentacional: el estado y el flujo viven en `WhatsAppOrderPanel`. */
export const WhatsAppOrderForm: React.FC<WhatsAppOrderFormProps> = ({
    isGuest,
    account,
    values,
    fieldErrors,
    onChange,
    submitting,
    error,
    notice,
    siteKey,
    captchaRef,
    onToken,
    onExpire,
    onCaptchaError,
    onSubmit,
    onCancel,
}) => {
    const { t } = useTranslation();
    const notesId = useId();

    return (
        <form onSubmit={onSubmit} className="flex flex-col gap-md" noValidate>
            <p className="text-text-secondary">
                {isGuest ? t('store.whatsapp.guestIntro') : t('store.whatsapp.accountIntro')}
            </p>

            {isGuest ? (
                <>
                    <TextField
                        label={t('store.whatsapp.name')}
                        value={values.name}
                        onChange={(v) => onChange('name', v)}
                        autoComplete="name"
                        error={fieldErrors.name}
                        disabled={submitting}
                    />
                    <TextField
                        label={t('store.whatsapp.phone')}
                        type="tel"
                        value={values.phone}
                        onChange={(v) => onChange('phone', v)}
                        autoComplete="tel-national"
                        hint="XXXX-XXXX"
                        error={fieldErrors.phone}
                        disabled={submitting}
                    />
                    <TextField
                        label={t('store.whatsapp.address')}
                        value={values.address}
                        onChange={(v) => onChange('address', v)}
                        autoComplete="street-address"
                        error={fieldErrors.address}
                        disabled={submitting}
                    />
                    {/* Honeypot: invisible para personas, tentador para bots. Sin label ni foco. */}
                    <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                        <input
                            type="text"
                            name="company_website"
                            tabIndex={-1}
                            autoComplete="off"
                            value={values.companyWebsite}
                            onChange={(e) => onChange('companyWebsite', e.target.value)}
                        />
                    </div>
                </>
            ) : (
                account &&
                (account.name || account.address) && (
                    <section className="rounded-md border border-border bg-surface p-md">
                        {account.name && <p className="font-semibold">{account.name}</p>}
                        {account.address && <p className="text-text-secondary">{account.address}</p>}
                    </section>
                )
            )}

            <div className="flex flex-col gap-1">
                <label htmlFor={notesId} className="text-sm font-semibold">
                    {t('store.whatsapp.notes')}
                </label>
                <textarea
                    id={notesId}
                    value={values.notes}
                    onChange={(e) => onChange('notes', e.target.value)}
                    maxLength={500}
                    rows={3}
                    disabled={submitting}
                    className={TEXTAREA}
                />
            </div>

            {isGuest && siteKey && (
                <CaptchaSlot
                    ref={captchaRef}
                    siteKey={siteKey}
                    action="guest_order"
                    onToken={onToken}
                    onExpire={onExpire}
                    onError={onCaptchaError}
                />
            )}

            {notice && (
                <p role="status" className="rounded-md border border-border bg-surface px-md py-sm text-sm font-medium">
                    {notice}
                </p>
            )}
            {error && (
                <p
                    role="alert"
                    className="rounded-md border border-error/40 bg-error-light px-md py-sm text-sm font-medium text-error-dark"
                >
                    {error}
                </p>
            )}

            <button type="submit" disabled={submitting} className={SUBMIT_BTN}>
                {submitting ? t('store.whatsapp.sending') : t('store.whatsapp.submit')}
            </button>
            <button type="button" onClick={onCancel} className={SECONDARY_LINK_BTN}>
                {t('store.whatsapp.cancel')}
            </button>
            {isGuest && (
                <Link
                    to={ROUTES.ACCOUNT}
                    state={{ from: { pathname: `${ROUTES.STORE}/carrito` } }}
                    className="text-center text-sm font-semibold text-primary underline-offset-4 hover:underline"
                >
                    {t('store.whatsapp.loginHint')}
                </Link>
            )}
        </form>
    );
};
