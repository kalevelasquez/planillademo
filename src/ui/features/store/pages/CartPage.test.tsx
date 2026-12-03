import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ whatsapp: { current: null as string | null } }));
vi.mock('../hooks/useStoreWhatsapp', () => ({ useStoreWhatsapp: () => mocks.whatsapp.current }));
vi.mock('../components/WhatsAppOrderPanel', () => ({
    WhatsAppOrderPanel: (props: { whatsappNumber: string; onClose: () => void }) => (
        <div role="dialog" aria-label="panel-whatsapp" data-number={props.whatsappNumber}>
            <button type="button" onClick={props.onClose}>
                cerrar-panel
            </button>
        </div>
    ),
}));

import CartPage from './CartPage';
import { useCartStore } from '../../../../store/cartStore';
import type { StoreProduct } from '../../../../services/storeService';

const P = (key: string, name: string, price: number): StoreProduct => ({
    productKey: key,
    name,
    caliber: null,
    quality: null,
    price,
    imageUrl: null,
    availability: 'Disponible',
});

const renderPage = () =>
    render(
        <MemoryRouter>
            <CartPage />
        </MemoryRouter>,
    );

beforeEach(() => {
    mocks.whatsapp.current = null;
    useCartStore.getState().clear();
    localStorage.clear();
});

describe('CartPage', () => {
    it('carrito vacio: mensaje y enlace al catalogo (sin boton de continuar)', () => {
        renderPage();
        expect(screen.getByText('Tu carrito está vacío.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver catálogo' })).toHaveAttribute('href', '/tienda');
        expect(screen.queryByRole('link', { name: 'Continuar con el pedido' })).toBeNull();
    });

    it('con productos: lineas, total estimado y continuar al checkout', () => {
        useCartStore.getState().add(P('a', 'Manzana', 10), 2);
        useCartStore.getState().add(P('b', 'Pera', 3), 1);
        renderPage();
        expect(screen.getByText('Manzana')).toBeInTheDocument();
        expect(screen.getByText('Pera')).toBeInTheDocument();
        expect(screen.getByText('Total estimado')).toBeInTheDocument();
        expect(screen.getByText('$23.00', { selector: 'aside span' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Continuar con el pedido' })).toHaveAttribute('href', '/tienda/checkout');
    });

    it('cambiar cantidad recalcula el total y quitar elimina la linea', async () => {
        useCartStore.getState().add(P('a', 'Manzana', 10), 1);
        useCartStore.getState().add(P('b', 'Pera', 3), 1);
        renderPage();
        await userEvent.click(screen.getByRole('button', { name: 'Aumentar cantidad de Manzana' }));
        expect(screen.getByText('$23.00', { selector: 'aside span' })).toBeInTheDocument();
        expect(useCartStore.getState().items.find((i) => i.productKey === 'a')?.qty).toBe(2);

        await userEvent.click(screen.getByRole('button', { name: 'Quitar Pera del carrito' }));
        expect(screen.queryByText('Pera')).toBeNull();
        expect(screen.getByText('$20.00', { selector: 'aside span' })).toBeInTheDocument();
    });

    describe('Pedir por WhatsApp (E3.6)', () => {
        it('sin numero configurado NO hay boton (aunque haya productos)', () => {
            useCartStore.getState().add(P('a', 'Manzana', 10), 1);
            renderPage();
            expect(screen.queryByRole('button', { name: 'Pedir por WhatsApp' })).toBeNull();
        });

        it('con numero pero carrito vacio NO hay boton', () => {
            mocks.whatsapp.current = '50377777777';
            renderPage();
            expect(screen.queryByRole('button', { name: 'Pedir por WhatsApp' })).toBeNull();
        });

        it('con numero y carrito: boton DEBAJO de "Continuar con el pedido"', () => {
            mocks.whatsapp.current = '50377777777';
            useCartStore.getState().add(P('a', 'Manzana', 10), 1);
            renderPage();
            const checkout = screen.getByRole('link', { name: 'Continuar con el pedido' });
            const wa = screen.getByRole('button', { name: 'Pedir por WhatsApp' });
            expect(checkout.compareDocumentPosition(wa) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            // El checkout normal sigue intacto.
            expect(checkout).toHaveAttribute('href', '/tienda/checkout');
        });

        it('al pulsarlo abre el panel con el numero; cerrar lo oculta', async () => {
            mocks.whatsapp.current = '50377777777';
            useCartStore.getState().add(P('a', 'Manzana', 10), 1);
            renderPage();
            expect(screen.queryByRole('dialog')).toBeNull();
            await userEvent.click(screen.getByRole('button', { name: 'Pedir por WhatsApp' }));
            expect(screen.getByRole('dialog', { name: 'panel-whatsapp' })).toHaveAttribute('data-number', '50377777777');
            await userEvent.click(screen.getByRole('button', { name: 'cerrar-panel' }));
            expect(screen.queryByRole('dialog')).toBeNull();
        });
    });
});
