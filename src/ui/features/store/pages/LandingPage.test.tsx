import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ list: vi.fn(), whatsapp: vi.fn() }));
vi.mock('../../../../services/storeService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/storeService')>()),
    listProducts: mocks.list,
    getStoreWhatsapp: mocks.whatsapp,
}));

import LandingPage from './LandingPage';
import { StoreError, type StoreProduct } from '../../../../services/storeService';

const mk = (key: string, name: string, over: Partial<StoreProduct> = {}): StoreProduct => ({
    productKey: key,
    name,
    caliber: null,
    quality: null,
    price: 2,
    imageUrl: 'https://cdn/x.webp',
    availability: 'Disponible',
    ...over,
});

const renderPage = () =>
    render(
        <MemoryRouter>
            <LandingPage />
        </MemoryRouter>,
    );

beforeEach(() => {
    vi.clearAllMocks();
    mocks.whatsapp.mockResolvedValue('50377777777');
});

describe('LandingPage', () => {
    it('muestra hero, propuestas de valor, como pedir y contacto', async () => {
        mocks.list.mockResolvedValue([mk('a', 'Banano')]);
        renderPage();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Fruta fresca para tu negocio');
        expect(screen.getByRole('heading', { name: 'Por qué comprar con nosotros' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Cómo pedir' })).toBeInTheDocument();
        expect(await screen.findByRole('heading', { name: 'Contacto comercial' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /^WhatsApp/ })).toHaveAttribute('href', 'https://wa.me/50377777777');
        await screen.findByRole('heading', { name: 'Productos destacados' });
    });

    it('destacados: pide un lote chico al RPC, prioriza disponibles con foto y limita a 4', async () => {
        mocks.list.mockResolvedValue([
            mk('x', 'Agotado Uno', { availability: 'Agotado' }),
            mk('s1', 'SinFoto', { imageUrl: null }),
            mk('c1', 'Con1'),
            mk('c2', 'Con2'),
            mk('c3', 'Con3'),
            mk('c4', 'Con4'),
        ]);
        renderPage();
        const list = await screen.findByRole('list', { name: 'Productos destacados' });
        const names = within(list).getAllByRole('heading').map((h) => h.textContent);
        expect(names).toEqual(['Con1', 'Con2', 'Con3', 'Con4']);
        expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ limit: 24 }));
        expect(screen.getByRole('link', { name: 'Ver todo el catálogo' })).toHaveAttribute('href', '/tienda');
    });

    it('sin tenant configurado la landing igual se renderiza (sin seccion de destacados ni errores)', async () => {
        mocks.list.mockRejectedValue(new StoreError('store.errors.store_unavailable'));
        renderPage();
        expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
        expect(await screen.findByRole('heading', { name: 'Contacto comercial' })).toBeInTheDocument();
        await vi.waitFor(() => expect(mocks.list).toHaveBeenCalled());
        expect(screen.queryByRole('heading', { name: 'Productos destacados' })).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('catalogo vacio o error de red: oculta los destacados sin romper la pagina', async () => {
        mocks.list.mockResolvedValue([]);
        const { unmount } = renderPage();
        await vi.waitFor(() => expect(mocks.list).toHaveBeenCalled());
        expect(screen.queryByRole('heading', { name: 'Productos destacados' })).toBeNull();
        unmount();

        mocks.list.mockRejectedValue(new StoreError('store.errors.generic'));
        renderPage();
        await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
        expect(screen.queryByRole('heading', { name: 'Productos destacados' })).toBeNull();
        expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    });

    it('ofrece crear cuenta (enlace al registro) y ya no anuncia "Próximamente"', async () => {
        mocks.list.mockResolvedValue([mk('a', 'Banano')]);
        renderPage();
        await screen.findByRole('heading', { name: 'Productos destacados' });
        expect(screen.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute('href', '/cuenta/registro');
        expect(screen.queryByText(/Próximamente/)).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('sin numero de WhatsApp configurado (y contacto placeholder) no hay seccion de contacto ni enlaces muertos', async () => {
        mocks.whatsapp.mockResolvedValue(null);
        mocks.list.mockResolvedValue([mk('a', 'Banano')]);
        renderPage();
        await screen.findByRole('heading', { name: 'Productos destacados' });
        expect(mocks.whatsapp).toHaveBeenCalled();
        expect(screen.queryByRole('heading', { name: 'Contacto comercial' })).toBeNull();
        expect(screen.queryByRole('link', { name: /^WhatsApp/ })).toBeNull();
    });
});
