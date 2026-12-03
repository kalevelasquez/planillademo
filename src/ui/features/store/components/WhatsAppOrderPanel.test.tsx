import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';

const mocks = vi.hoisted(() => ({
    createOrder: vi.fn(),
    createGuest: vi.fn(),
    account: vi.fn(),
    reset: vi.fn(),
    session: { current: null as unknown },
    status: { current: 'ready' as 'ready' | 'loading' },
    siteKey: { current: 'site-key' },
}));

vi.mock('../../../../services/storeService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/storeService')>()),
    createStoreOrder: mocks.createOrder,
    createGuestOrder: mocks.createGuest,
    getMyAccount: mocks.account,
}));
vi.mock('../../../../config/env', () => ({
    get TURNSTILE_SITE_KEY() {
        return mocks.siteKey.current;
    },
    STORE_CAPTCHA_ENABLED: false,
    STORE_TENANT_ID: 'tenant',
}));
vi.mock('../../../../store/storeSessionStore', () => ({
    useStoreSessionStore: (selector?: (s: unknown) => unknown) => {
        const state = { session: mocks.session.current, status: mocks.status.current };
        return selector ? selector(state) : state;
    },
}));
vi.mock('./CaptchaSlot', () => ({
    CaptchaSlot: React.forwardRef(
        (
            props: { onToken?: (t: string) => void; onError?: () => void; onExpire?: () => void },
            ref: React.Ref<{ reset: () => void }>,
        ) => {
            React.useImperativeHandle(ref, () => ({ reset: mocks.reset }));
            return (
                <div>
                    <button type="button" onClick={() => props.onToken?.('tok-1')}>
                        resolver-captcha
                    </button>
                    <button type="button" onClick={() => props.onError?.()}>
                        fallar-captcha
                    </button>
                    <button type="button" onClick={() => props.onExpire?.()}>
                        expirar-captcha
                    </button>
                </div>
            );
        },
    ),
}));

import { WhatsAppOrderPanel } from './WhatsAppOrderPanel';
import { useCartStore, CART_STORAGE_KEY } from '../../../../store/cartStore';
import { StoreError, type StoreProduct } from '../../../../services/storeService';

const P = (key: string, name: string, price: number): StoreProduct => ({
    productKey: key,
    name,
    caliber: 'C1',
    quality: 'Primera',
    price,
    imageUrl: null,
    availability: 'Disponible',
});

const assign = vi.fn();
const realLocation = window.location;
const onClose = vi.fn();

const renderPanel = () =>
    render(
        <MemoryRouter>
            <WhatsAppOrderPanel whatsappNumber="50377777777" onClose={onClose} />
        </MemoryRouter>,
    );

const decodedText = (): string => {
    const url = String(assign.mock.calls[0][0]);
    return decodeURIComponent(url.split('?text=')[1]);
};

const fillGuest = async (over: { name?: string; phone?: string; address?: string } = {}) => {
    await userEvent.type(screen.getByLabelText('Nombre'), over.name ?? 'Ana Pérez');
    await userEvent.type(screen.getByLabelText('Teléfono'), over.phone ?? '77777777');
    await userEvent.type(screen.getByLabelText('Dirección de entrega'), over.address ?? 'Col. Escalón, calle 3');
};
const submit = () => userEvent.click(screen.getByRole('button', { name: 'Enviar por WhatsApp' }));

beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.current = null;
    mocks.status.current = 'ready';
    mocks.siteKey.current = 'site-key';
    mocks.account.mockResolvedValue({
        contactName: 'Ana Perez',
        phone: '70001111',
        address: 'Calle 1 #2',
        department: 'San Salvador',
        municipality: 'Soyapango',
        email: 'ana@x.com',
    });
    Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, assign } });
    localStorage.clear();
    sessionStorage.clear();
    useCartStore.getState().clear();
    useCartStore.getState().add(P('a', 'Manzana', 10), 2);
});
afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
    vi.restoreAllMocks();
});

describe('WhatsAppOrderPanel - sesion cargando (FIX-B)', () => {
    it('mientras la sesion de tienda carga NO muestra el formulario de invitado (ni captcha) y si un estado de carga', async () => {
        mocks.status.current = 'loading';
        renderPanel();
        expect(screen.getByRole('status')).toHaveTextContent('Cargando...');
        expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'resolver-captcha' })).not.toBeInTheDocument();
        expect(mocks.account).not.toHaveBeenCalled();
    });

    it('con sesion ya resuelta (ready + sesion) muestra el formulario de cuenta, nunca el de invitado', async () => {
        mocks.session.current = { user: { id: 'u1' } };
        renderPanel();
        await waitFor(() => expect(mocks.account).toHaveBeenCalled());
        expect(screen.queryByLabelText('Teléfono')).not.toBeInTheDocument();
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
});

describe('WhatsAppOrderPanel - invitado', () => {
    it('OK: crea por la Edge Function, vacia el carrito, guarda lastWhatsAppOrder y abre WhatsApp CON numero', async () => {
        mocks.createGuest.mockResolvedValue({ kind: 'ok', orderNumber: 'PED-20261202-0001' });
        renderPanel();
        await fillGuest();
        await userEvent.type(screen.getByLabelText('Notas para el pedido (opcional)'), 'tocar timbre');
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await submit();

        await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
        expect(mocks.createGuest).toHaveBeenCalledWith({
            name: 'Ana Pérez',
            phone: '7777-7777',
            address: 'Col. Escalón, calle 3',
            notes: 'tocar timbre',
            items: [{ productKey: 'a', quantity: 2 }],
            turnstileToken: 'tok-1',
            companyWebsite: '',
        });
        expect(mocks.createOrder).not.toHaveBeenCalled();
        expect(mocks.account).not.toHaveBeenCalled();

        expect(String(assign.mock.calls[0][0]).startsWith('https://wa.me/50377777777?text=')).toBe(true);
        const text = decodedText();
        expect(text).toContain('Pedido: PED-20261202-0001');
        expect(text).toContain('- 2 x Manzana (C1, Primera)');
        expect(text).toContain('Total estimado: $20.00 (sujeto a confirmación)');
        expect(text).toContain('Nombre: Ana Pérez');
        expect(text).toContain('Dirección: Col. Escalón, calle 3');
        expect(text).not.toContain('"');

        expect(useCartStore.getState().items).toEqual([]);
        const saved = JSON.parse(sessionStorage.getItem('lastWhatsAppOrder') ?? '{}');
        expect(saved.orderNumber).toBe('PED-20261202-0001');
    });

    it('DEGRADADO (techo/tecnico): NO vacia el carrito, avisa y abre WhatsApp SIN linea Pedido', async () => {
        mocks.createGuest.mockResolvedValue({ kind: 'degraded' });
        renderPanel();
        await fillGuest();
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await submit();

        await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
        expect(decodedText()).not.toContain('Pedido:');
        expect(decodedText()).toContain('- 2 x Manzana (C1, Primera)');
        expect(useCartStore.getState().items).toHaveLength(1);
        expect(sessionStorage.getItem('lastWhatsAppOrder')).toBeNull();
        expect(screen.getByRole('status')).toHaveTextContent('Te llevamos a WhatsApp; el pedido se confirma por chat.');
    });

    it('NEGOCIO: muestra el mensaje, NO abre WhatsApp, conserva carrito y reinicia el captcha (token de un solo uso)', async () => {
        mocks.createGuest.mockResolvedValue({ kind: 'business', i18nKey: 'store.whatsapp.errors.too_many_pending' });
        renderPanel();
        await fillGuest();
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await submit();

        expect(await screen.findByRole('alert')).toHaveTextContent(/varios pedidos pendientes/);
        expect(assign).not.toHaveBeenCalled();
        expect(useCartStore.getState().items).toHaveLength(1);
        expect(mocks.reset).toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Enviar por WhatsApp' })).toBeEnabled();
    });

    it('captcha_failed: mensaje de captcha y reset del widget', async () => {
        mocks.createGuest.mockResolvedValue({
            kind: 'business',
            i18nKey: 'store.whatsapp.captchaFailed',
            resetCaptcha: true,
        });
        renderPanel();
        await fillGuest();
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await submit();

        expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos verificar/);
        expect(mocks.reset).toHaveBeenCalled();
        expect(assign).not.toHaveBeenCalled();
    });

    it('stock insuficiente nombra el producto', async () => {
        mocks.createGuest.mockResolvedValue({
            kind: 'business',
            i18nKey: 'store.errors.insufficient_availability',
            product: 'Manzana',
        });
        renderPanel();
        await fillGuest();
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await submit();
        expect(await screen.findByRole('alert')).toHaveTextContent(/disponibilidad de Manzana/);
    });

    it('valida en el front (nombre, telefono con normalizeSvPhone, direccion) y no llama al servicio', async () => {
        renderPanel();
        await userEvent.type(screen.getByLabelText('Nombre'), 'A');
        await userEvent.type(screen.getByLabelText('Teléfono'), '57777777');
        await userEvent.type(screen.getByLabelText('Dirección de entrega'), 'ab');
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await submit();

        expect(screen.getByText(/Ingresá tu nombre/)).toBeInTheDocument();
        expect(screen.getByText(/teléfono válido de El Salvador/)).toBeInTheDocument();
        expect(screen.getByText(/Ingresá una dirección de entrega/)).toBeInTheDocument();
        expect(mocks.createGuest).not.toHaveBeenCalled();
        expect(assign).not.toHaveBeenCalled();
    });

    it('mascara del telefono: 77777777 se muestra como 7777-7777', async () => {
        renderPanel();
        await userEvent.type(screen.getByLabelText('Teléfono'), '77777777');
        expect(screen.getByLabelText('Teléfono')).toHaveValue('7777-7777');
    });

    it('sin token de captcha (no lo resolvio): pide verificar y no llama al servicio', async () => {
        renderPanel();
        await fillGuest();
        await submit();
        expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos verificar/);
        expect(mocks.createGuest).not.toHaveBeenCalled();
        expect(assign).not.toHaveBeenCalled();
    });

    it('token expirado: hay que volver a verificar', async () => {
        renderPanel();
        await fillGuest();
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await userEvent.click(screen.getByRole('button', { name: 'expirar-captcha' }));
        await submit();
        expect(mocks.createGuest).not.toHaveBeenCalled();
    });

    it('widget que no carga (onError) = DEGRADADO: no llama a la Edge Function y abre WhatsApp sin numero', async () => {
        renderPanel();
        await fillGuest();
        await userEvent.click(screen.getByRole('button', { name: 'fallar-captcha' }));
        await submit();

        await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
        expect(mocks.createGuest).not.toHaveBeenCalled();
        expect(decodedText()).not.toContain('Pedido:');
        expect(useCartStore.getState().items).toHaveLength(1);
    });

    it('sin VITE_TURNSTILE_SITE_KEY: degrada directo con console.warn, sin captcha ni llamada al servicio', async () => {
        mocks.siteKey.current = '';
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        renderPanel();
        expect(screen.queryByRole('button', { name: 'resolver-captcha' })).toBeNull();
        await fillGuest();
        await submit();

        await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
        expect(mocks.createGuest).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalled();
        expect(decodedText()).not.toContain('Pedido:');
        expect(useCartStore.getState().items).toHaveLength(1);
    });

    it('el honeypot lleno viaja en companyWebsite', async () => {
        mocks.createGuest.mockResolvedValue({ kind: 'ok', orderNumber: null });
        const { container } = renderPanel();
        await fillGuest();
        await userEvent.type(container.querySelector('input[name="company_website"]') as HTMLInputElement, 'bot.com');
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await submit();
        await waitFor(() => expect(mocks.createGuest).toHaveBeenCalled());
        expect(mocks.createGuest.mock.calls[0][0].companyWebsite).toBe('bot.com');
    });

    it('boton deshabilitado mientras corre: un segundo click no duplica el pedido', async () => {
        let resolve!: (v: unknown) => void;
        mocks.createGuest.mockReturnValue(new Promise((r) => (resolve = r)));
        renderPanel();
        await fillGuest();
        await userEvent.click(screen.getByRole('button', { name: 'resolver-captcha' }));
        await submit();

        const busy = await screen.findByRole('button', { name: 'Enviando…' });
        expect(busy).toBeDisabled();
        await userEvent.click(busy);
        expect(mocks.createGuest).toHaveBeenCalledTimes(1);
        resolve({ kind: 'ok', orderNumber: 'PED-1' });
        await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    });

    it('cancelar y Escape cierran el panel', async () => {
        renderPanel();
        await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(onClose).toHaveBeenCalledTimes(1);
        await userEvent.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('es un dialogo modal accesible', () => {
        renderPanel();
        const dialog = screen.getByRole('dialog', { name: 'Pedir por WhatsApp' });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
    });
});

describe('WhatsAppOrderPanel - con sesion', () => {
    beforeEach(() => {
        mocks.session.current = { user: { id: 'u1' } };
    });

    it('precarga nombre/direccion de la cuenta (solo lectura) y NO pide telefono ni captcha', async () => {
        renderPanel();
        expect(await screen.findByText('Ana Perez')).toBeInTheDocument();
        expect(screen.getByText('Calle 1 #2, Soyapango, San Salvador')).toBeInTheDocument();
        expect(screen.queryByLabelText('Teléfono')).toBeNull();
        expect(screen.queryByRole('button', { name: 'resolver-captcha' })).toBeNull();
    });

    it('OK: createStoreOrder(items, notas, whatsapp), vacia carrito, abre WhatsApp con numero y datos de la cuenta', async () => {
        mocks.createOrder.mockResolvedValue({ orderId: 'o1', orderNumber: 'PED-20261202-0002', total: 20 });
        renderPanel();
        await screen.findByText('Ana Perez');
        await userEvent.type(screen.getByLabelText('Notas para el pedido (opcional)'), 'portón negro');
        await submit();

        await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
        expect(mocks.createOrder).toHaveBeenCalledWith([{ productKey: 'a', quantity: 2 }], 'portón negro', 'whatsapp');
        expect(mocks.createGuest).not.toHaveBeenCalled();
        const text = decodedText();
        expect(text).toContain('Pedido: PED-20261202-0002');
        expect(text).toContain('Nombre: Ana Perez');
        expect(text).toContain('Dirección: Calle 1 #2, Soyapango, San Salvador');
        expect(useCartStore.getState().items).toEqual([]);
        expect(JSON.parse(sessionStorage.getItem('lastWhatsAppOrder') ?? '{}').orderNumber).toBe('PED-20261202-0002');
    });

    it('NEGOCIO (tope de pendientes SW006): mensaje, sin abrir WhatsApp, carrito intacto', async () => {
        mocks.createOrder.mockRejectedValue(new StoreError('store.errors.too_many_pending'));
        renderPanel();
        await screen.findByText('Ana Perez');
        await submit();
        expect(await screen.findByRole('alert')).toHaveTextContent(/varios pedidos pendientes/);
        expect(assign).not.toHaveBeenCalled();
        expect(useCartStore.getState().items).toHaveLength(1);
    });

    it('DEGRADADO (error tecnico/red): abre WhatsApp sin numero y NO vacia el carrito', async () => {
        mocks.createOrder.mockRejectedValue(new StoreError('store.errors.generic'));
        renderPanel();
        await screen.findByText('Ana Perez');
        await submit();
        await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
        expect(decodedText()).not.toContain('Pedido:');
        expect(useCartStore.getState().items).toHaveLength(1);
        expect(screen.getByRole('status')).toBeInTheDocument();
    });

    it('persistencia del carrito: solo se limpia con exito (localStorage)', async () => {
        mocks.createOrder.mockRejectedValue(new TypeError('Failed to fetch'));
        renderPanel();
        await screen.findByText('Ana Perez');
        await submit();
        await waitFor(() => expect(assign).toHaveBeenCalled());
        expect(JSON.parse(localStorage.getItem(CART_STORAGE_KEY) ?? '{}').state.items).toHaveLength(1);
    });
});
