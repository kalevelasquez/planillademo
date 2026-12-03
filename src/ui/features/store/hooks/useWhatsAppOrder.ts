import { useCallback, useRef, useState } from 'react';
import type React from 'react';
import { useTranslation } from 'react-i18next';
import { TURNSTILE_SITE_KEY } from '../../../../config/env';
import { cartEstimatedTotal, useCartStore } from '../../../../store/cartStore';
import { createGuestOrder, createStoreOrder } from '../../../../services/storeService';
import { maskSvPhoneInput, normalizeSvPhone } from '../../../../utils/phoneUtils';
import { buildWhatsAppOrder, type WhatsAppOrderLabels } from '../../../../utils/whatsappOrderMessage';
import { classifyLoggedInOrderError, type WhatsAppOrderOutcome } from '../whatsappOrderFlow';
import type { CaptchaSlotHandle } from '../components/CaptchaSlot';
import type { WhatsAppOrderValues } from '../components/WhatsAppOrderForm';

/** Clave de `sessionStorage` con el ultimo pedido enviado por WhatsApp (referencia para el cliente). */
export const LAST_WHATSAPP_ORDER_KEY = 'lastWhatsAppOrder';

interface Params {
    whatsappNumber: string;
    isGuest: boolean;
    /** Datos de la cuenta (solo con sesion): van en el mensaje; el servidor usa la cuenta. */
    account: { name: string | null; address: string | null } | null;
    captchaRef: React.RefObject<CaptchaSlotHandle | null>;
}

type FieldErrors = Partial<Record<'name' | 'phone' | 'address', string>>;

const EMPTY: WhatsAppOrderValues = { name: '', phone: '', address: '', notes: '', companyWebsite: '' };

const rememberOrder = (orderNumber: string | null): void => {
    try {
        sessionStorage.setItem(LAST_WHATSAPP_ORDER_KEY, JSON.stringify({ orderNumber, at: Date.now() }));
    } catch {
        // sessionStorage puede no estar disponible (modo privado): la referencia es opcional.
    }
};

/**
 * Flujo de "Pedir por WhatsApp" (design E.8): validar -> crear el pedido (cuenta o Edge Function) ->
 * clasificar -> navegar con `location.assign` (seguro tras un `await` en iOS, a diferencia de
 * `window.open`).
 *
 *  - ok       vacia el carrito, guarda `lastWhatsAppOrder` y abre WhatsApp con el numero de pedido.
 *  - degraded NO vacia el carrito, avisa y abre WhatsApp SIN numero (el pedido se confirma por chat).
 *  - business muestra el mensaje y NO navega (reinicia el captcha: el token es de un solo uso).
 */
export function useWhatsAppOrder({ whatsappNumber, isGuest, account, captchaRef }: Params) {
    const { t } = useTranslation();
    const clearCart = useCartStore((s) => s.clear);

    const [values, setValues] = useState<WhatsAppOrderValues>(EMPTY);
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const token = useRef<string | null>(null);
    const widgetDown = useRef(false);
    const busy = useRef(false);

    const setField = useCallback((field: keyof WhatsAppOrderValues, value: string) => {
        setValues((v) => ({ ...v, [field]: field === 'phone' ? maskSvPhoneInput(value) : value }));
        setFieldErrors((e) => (field in e ? { ...e, [field]: undefined } : e));
    }, []);

    const onToken = useCallback((tok: string) => {
        token.current = tok;
    }, []);
    const onExpire = useCallback(() => {
        token.current = null;
    }, []);
    const onCaptchaError = useCallback(() => {
        token.current = null;
        widgetDown.current = true;
    }, []);

    const labels: WhatsAppOrderLabels = {
        header: t('store.whatsapp.msg.header'),
        order: t('store.whatsapp.msg.order'),
        name: t('store.whatsapp.msg.name'),
        address: t('store.whatsapp.msg.address'),
        total: (amount) => t('store.whatsapp.msg.total', { amount }),
        more: (count) => t('store.whatsapp.msg.more', { count }),
    };

    const validateGuest = (): FieldErrors => {
        const errors: FieldErrors = {};
        const name = values.name.trim();
        const address = values.address.trim();
        if (name.length < 2 || name.length > 120) errors.name = t('store.whatsapp.errors.invalid_name');
        if (!normalizeSvPhone(values.phone)) errors.phone = t('store.whatsapp.errors.invalid_phone');
        if (address.length < 5 || address.length > 300) errors.address = t('store.whatsapp.errors.invalid_address');
        return errors;
    };

    const businessMessage = (outcome: Extract<WhatsAppOrderOutcome, { kind: 'business' }>): string => {
        if (outcome.i18nKey === 'store.errors.insufficient_availability' && !outcome.product) {
            return t('store.errors.insufficient_availability_generic');
        }
        // Las claves vienen de los clasificadores (todas existen en es/en, verificado por storeI18n.test).
        return t(outcome.i18nKey as 'store.errors.generic', { product: outcome.product });
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy.current) return;

        const items = useCartStore.getState().items;
        if (items.length === 0) {
            setError(t('store.errors.invalid_items'));
            return;
        }

        setError(null);
        setNotice(null);

        if (isGuest) {
            const errors = validateGuest();
            setFieldErrors(errors);
            if (Object.keys(errors).length > 0) return;
        }

        const orderItems = items.map((i) => ({ productKey: i.productKey, quantity: i.qty }));
        const guestMode: 'call' | 'degrade' | 'needsToken' = !isGuest
            ? 'call'
            : !TURNSTILE_SITE_KEY
              ? 'degrade'
              : widgetDown.current
                ? 'degrade'
                : token.current
                  ? 'call'
                  : 'needsToken';

        if (guestMode === 'needsToken') {
            setError(t('store.whatsapp.captchaFailed'));
            return;
        }
        if (guestMode === 'degrade' && !TURNSTILE_SITE_KEY) {
            console.warn('[store] VITE_TURNSTILE_SITE_KEY no esta configurada: el pedido de invitado se envia solo por WhatsApp.');
        }

        busy.current = true;
        setSubmitting(true);
        let outcome: WhatsAppOrderOutcome;
        try {
            if (guestMode === 'degrade') {
                outcome = { kind: 'degraded' };
            } else if (!isGuest) {
                try {
                    const order = await createStoreOrder(orderItems, values.notes, 'whatsapp');
                    outcome = { kind: 'ok', orderNumber: order.orderNumber };
                } catch (err) {
                    outcome = classifyLoggedInOrderError(err);
                }
            } else {
                outcome = await createGuestOrder({
                    name: values.name,
                    phone: values.phone,
                    address: values.address,
                    notes: values.notes,
                    items: orderItems,
                    turnstileToken: token.current ?? '',
                    companyWebsite: values.companyWebsite,
                });
                // El token de Turnstile es de un solo uso: despues de cualquier intento hay que pedir otro.
                token.current = null;
            }
        } finally {
            busy.current = false;
            setSubmitting(false);
        }

        if (outcome.kind === 'business') {
            setError(businessMessage(outcome));
            if (isGuest) captchaRef.current?.reset();
            return;
        }

        const orderNumber = outcome.kind === 'ok' ? outcome.orderNumber : null;
        const { url } = buildWhatsAppOrder(
            whatsappNumber,
            {
                orderNumber,
                items: items.map((i) => ({ name: i.name, caliber: i.caliber, quality: i.quality, qty: i.qty })),
                estimatedTotal: cartEstimatedTotal(items),
                name: isGuest ? values.name : account?.name,
                address: isGuest ? values.address : account?.address,
            },
            labels,
        );

        if (outcome.kind === 'ok') {
            clearCart();
            rememberOrder(orderNumber);
        } else {
            setNotice(t('store.whatsapp.degraded'));
        }
        window.location.assign(url);
    };

    return {
        values,
        setField,
        fieldErrors,
        submitting,
        error,
        notice,
        onToken,
        onExpire,
        onCaptchaError,
        submit,
        siteKey: TURNSTILE_SITE_KEY,
    };
}
