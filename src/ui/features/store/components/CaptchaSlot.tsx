import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { STORE_CAPTCHA_ENABLED } from '../../../../config/env';

export const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
    render: (
        el: HTMLElement,
        options: {
            sitekey: string;
            action?: string;
            callback: (token: string) => void;
            'expired-callback': () => void;
            'error-callback': () => void;
        },
    ) => string;
    reset: (widgetId?: string) => void;
    remove: (widgetId?: string) => void;
}

const getTurnstile = (): TurnstileApi | undefined =>
    (window as unknown as { turnstile?: TurnstileApi }).turnstile;

/**
 * Espera a que `window.turnstile` exista. Inyecta `api.js?render=explicit` UNA sola vez (la
 * deduplicacion es por el propio `<script>` en el DOM, sin estado de modulo) y devuelve la funcion
 * de cancelacion. Si el script falla (red, adblock) lo quita para permitir un reintento y avisa.
 */
const whenTurnstileReady = (onReady: (api: TurnstileApi) => void, onFail: () => void): (() => void) => {
    const ready = getTurnstile();
    if (ready) {
        onReady(ready);
        return () => {};
    }

    let script = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT_SRC}"]`);
    if (!script) {
        script = document.createElement('script');
        script.src = TURNSTILE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
    }
    const el = script;

    const handleLoad = () => {
        const api = getTurnstile();
        if (api) onReady(api);
        else onFail();
    };
    const handleError = () => {
        el.remove();
        onFail();
    };
    el.addEventListener('load', handleLoad);
    el.addEventListener('error', handleError);
    return () => {
        el.removeEventListener('load', handleLoad);
        el.removeEventListener('error', handleError);
    };
};

export interface CaptchaSlotHandle {
    /** Reinicia el widget (p. ej. tras `captcha_failed`: el token es de un solo uso). */
    reset: () => void;
}

interface CaptchaSlotProps {
    /** Por defecto lo decide `VITE_STORE_CAPTCHA_ENABLED`. Solo aplica al modo legado sin `siteKey`. */
    enabled?: boolean;
    /** Site key de Turnstile. Sin ella el componente es un NO-OP (Login/Registro no cambian). */
    siteKey?: string;
    /** Accion de Turnstile; el servidor la valida (`guest_order`). */
    action?: string;
    onToken?: (token: string) => void;
    onExpire?: () => void;
    /** Error del widget o script que no carga (red, adblock). */
    onError?: () => void;
}

/**
 * Punto de enganche del captcha. Con `siteKey` monta un widget Cloudflare Turnstile (carga lazy del
 * script); sin ella es un NO-OP, asi login/registro conservan su conducta de v1.
 */
export const CaptchaSlot = forwardRef<CaptchaSlotHandle, CaptchaSlotProps>(function CaptchaSlot(
    { enabled = STORE_CAPTCHA_ENABLED, siteKey, action, onToken, onExpire, onError },
    ref,
) {
    void enabled;
    const containerRef = useRef<HTMLDivElement>(null);
    const widgetIdRef = useRef<string | null>(null);
    const apiRef = useRef<TurnstileApi | null>(null);
    // Callbacks en refs: cambiar un handler no debe re-renderizar (ni reiniciar) el widget.
    const handlers = useRef({ onToken, onExpire, onError });
    // Se actualiza tras el commit (no durante el render); declarado antes del efecto del widget.
    useEffect(() => {
        handlers.current = { onToken, onExpire, onError };
    });

    useImperativeHandle(ref, () => ({
        reset: () => {
            if (apiRef.current && widgetIdRef.current !== null) apiRef.current.reset(widgetIdRef.current);
        },
    }));

    useEffect(() => {
        if (!siteKey) return;
        let cancelled = false;
        const cancelWait = whenTurnstileReady(
            (api) => {
                const el = containerRef.current;
                if (cancelled || !el) return;
                apiRef.current = api;
                widgetIdRef.current = api.render(el, {
                    sitekey: siteKey,
                    action,
                    callback: (token) => handlers.current.onToken?.(token),
                    'expired-callback': () => handlers.current.onExpire?.(),
                    'error-callback': () => handlers.current.onError?.(),
                });
            },
            () => {
                if (!cancelled) handlers.current.onError?.();
            },
        );
        return () => {
            cancelled = true;
            cancelWait();
            if (apiRef.current && widgetIdRef.current !== null) apiRef.current.remove(widgetIdRef.current);
            widgetIdRef.current = null;
            apiRef.current = null;
        };
    }, [siteKey, action]);

    if (!siteKey) return null;
    return <div ref={containerRef} data-testid="turnstile-widget" />;
});
