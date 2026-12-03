import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import React from 'react';
import { CaptchaSlot, TURNSTILE_SCRIPT_SRC, type CaptchaSlotHandle } from './CaptchaSlot';

type TurnstileOptions = {
    sitekey: string;
    action?: string;
    callback: (token: string) => void;
    'expired-callback': () => void;
    'error-callback': () => void;
};

const scripts = () => document.querySelectorAll(`script[src="${TURNSTILE_SCRIPT_SRC}"]`);

const installTurnstile = () => {
    const api = { render: vi.fn<(el: HTMLElement, opts: TurnstileOptions) => string>(() => 'widget-1'), reset: vi.fn(), remove: vi.fn() };
    (window as unknown as { turnstile?: typeof api }).turnstile = api;
    return api;
};

beforeEach(() => {
    delete (window as unknown as { turnstile?: unknown }).turnstile;
    scripts().forEach((s) => s.remove());
});
afterEach(() => {
    delete (window as unknown as { turnstile?: unknown }).turnstile;
    scripts().forEach((s) => s.remove());
});

describe('CaptchaSlot sin siteKey (NO-OP: Login/Registro intactos)', () => {
    it('no renderiza nada con el captcha apagado', () => {
        const { container } = render(<CaptchaSlot enabled={false} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('encendido pero sin siteKey no inyecta script ni widget', () => {
        const { container } = render(<CaptchaSlot enabled onToken={() => {}} />);
        expect(container).toBeEmptyDOMElement();
        expect(scripts().length).toBe(0);
    });
});

describe('CaptchaSlot con siteKey (Turnstile)', () => {
    it('inyecta api.js?render=explicit y renderiza el widget al cargar, con sitekey y action', () => {
        const { container } = render(<CaptchaSlot siteKey="site-key" action="guest_order" />);
        expect(TURNSTILE_SCRIPT_SRC).toBe('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
        expect(scripts().length).toBe(1);

        const api = installTurnstile();
        act(() => {
            scripts()[0].dispatchEvent(new Event('load'));
        });

        expect(api.render).toHaveBeenCalledTimes(1);
        const [el, opts] = api.render.mock.calls[0];
        expect(container.contains(el)).toBe(true);
        expect(opts.sitekey).toBe('site-key');
        expect(opts.action).toBe('guest_order');
    });

    it('si turnstile ya esta cargado renderiza directo sin volver a inyectar el script', () => {
        const api = installTurnstile();
        render(<CaptchaSlot siteKey="k" action="guest_order" />);
        expect(api.render).toHaveBeenCalledTimes(1);
        expect(scripts().length).toBe(0);
    });

    it('dos instancias inyectan el script UNA sola vez y ambas renderizan al cargar', () => {
        render(
            <>
                <CaptchaSlot siteKey="k" action="a" />
                <CaptchaSlot siteKey="k" action="b" />
            </>,
        );
        expect(scripts().length).toBe(1);
        const api = installTurnstile();
        act(() => {
            scripts()[0].dispatchEvent(new Event('load'));
        });
        expect(api.render).toHaveBeenCalledTimes(2);
    });

    it('callback => onToken; expired-callback => onExpire; error-callback => onError', () => {
        const api = installTurnstile();
        const onToken = vi.fn();
        const onExpire = vi.fn();
        const onError = vi.fn();
        render(<CaptchaSlot siteKey="k" action="guest_order" onToken={onToken} onExpire={onExpire} onError={onError} />);
        const opts = api.render.mock.calls[0][1];

        opts.callback('tok-123');
        expect(onToken).toHaveBeenCalledWith('tok-123');
        opts['expired-callback']();
        expect(onExpire).toHaveBeenCalledTimes(1);
        opts['error-callback']();
        expect(onError).toHaveBeenCalledTimes(1);
    });

    it('el script que falla al cargar (red/adblock) dispara onError y se puede reintentar', () => {
        const onError = vi.fn();
        render(<CaptchaSlot siteKey="k" action="guest_order" onError={onError} />);
        act(() => {
            scripts()[0].dispatchEvent(new Event('error'));
        });
        expect(onError).toHaveBeenCalledTimes(1);
        expect(scripts().length).toBe(0);
    });

    it('expone reset() por ref y lo delega a turnstile.reset(widgetId)', () => {
        const api = installTurnstile();
        const ref = React.createRef<CaptchaSlotHandle>();
        render(<CaptchaSlot ref={ref} siteKey="k" action="guest_order" />);
        act(() => ref.current?.reset());
        expect(api.reset).toHaveBeenCalledWith('widget-1');
    });

    it('al desmontar remueve el widget', () => {
        const api = installTurnstile();
        const { unmount } = render(<CaptchaSlot siteKey="k" action="guest_order" />);
        unmount();
        expect(api.remove).toHaveBeenCalledWith('widget-1');
    });

    it('si se desmonta antes de que cargue el script no renderiza nada despues', () => {
        const { unmount } = render(<CaptchaSlot siteKey="k" action="guest_order" />);
        const script = scripts()[0];
        unmount();
        const api = installTurnstile();
        act(() => {
            script.dispatchEvent(new Event('load'));
        });
        expect(api.render).not.toHaveBeenCalled();
    });
});
