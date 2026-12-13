import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ list: vi.fn(), byKeys: vi.fn() }));
vi.mock('../../../../services/storeService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/storeService')>()),
    listMyOrders: mocks.list,
    getProductsByKeys: mocks.byKeys,
}));
import { useCartStore } from '../../../../store/cartStore';
import { Routes, Route } from 'react-router-dom';

import MyOrdersPage from './MyOrdersPage';
import { StoreError, toCustomerStatus, type MyOrder } from '../../../../services/storeService';

const ORDER = (n: string, status: string, total: number): MyOrder => ({
    id: `id-${n}`,
    orderNumber: n,
    status,
    customerStatus: toCustomerStatus(status),
    awaitingConfirmation: status === 'Pending',
    total,
    createdAt: '2026-12-08T18:00:00Z',
    items: [{ name: 'Pera', caliber: null, quality: null, quantity: 2, unitPrice: total / 2, lineTotal: total, productKey: null }],
});

const renderPage = () =>
    render(
        <MemoryRouter>
            <MyOrdersPage />
        </MemoryRouter>,
    );

beforeEach(() => vi.clearAllMocks());

describe('MyOrdersPage', () => {
    it('carga accesible y luego lista los pedidos con su estado', async () => {
        mocks.list.mockResolvedValue([ORDER('PED-1', 'Pending', 20), ORDER('PED-2', 'Approved', 30)]);
        renderPage();
        expect(screen.getByRole('status')).toHaveTextContent('Cargando tus pedidos');
        expect(await screen.findByText('Pedido PED-1')).toBeInTheDocument();
        expect(screen.getByText('Pedido PED-2')).toBeInTheDocument();
        expect(screen.getByText('Pendiente de confirmación')).toBeInTheDocument();
        expect(screen.getAllByText('Recibido')).toHaveLength(2);
        expect(screen.getByRole('heading', { name: 'Mis pedidos' })).toBeInTheDocument();
    });

    it('pedido rechazado: muestra el motivo al cliente', async () => {
        mocks.list.mockResolvedValue([{ ...ORDER('PED-7', 'Cancelled', 10), rejectionReason: 'Fuera de zona de entrega' }]);
        renderPage();
        expect(await screen.findByText('Pedido PED-7')).toBeInTheDocument();
        expect(screen.getByText('Motivo: Fuera de zona de entrega')).toBeInTheDocument();
    });

    it('sin pedidos: mensaje vacio', async () => {
        mocks.list.mockResolvedValue([]);
        renderPage();
        expect(await screen.findByText('Todavía no hiciste ningún pedido.')).toBeInTheDocument();
    });

    it('error: alerta traducida y "Reintentar" vuelve a consultar', async () => {
        mocks.list.mockRejectedValueOnce(new StoreError('store.errors.generic'));
        renderPage();
        expect(await screen.findByRole('alert')).toHaveTextContent('Ocurrió un error inesperado');
        mocks.list.mockResolvedValueOnce([ORDER('PED-9', 'Cancelled', 10)]);
        await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(await screen.findByText('Pedido PED-9')).toBeInTheDocument();
        expect(screen.getByText('Cancelado')).toBeInTheDocument();
        expect(mocks.list).toHaveBeenCalledTimes(2);
    });
});

describe('MyOrdersPage: Repetir pedido', () => {
    const KEYED = (n: string, items: Array<[string, string, number]>): MyOrder => ({
        ...ORDER(n, 'Approved', 30),
        items: items.map(([key, name, quantity]) => ({ name, caliber: null, quality: null, quantity, unitPrice: 1, lineTotal: quantity, productKey: key })),
    });
    const product = (key: string, name: string, price: number, availability: 'Disponible' | 'Agotado' = 'Disponible') => ({
        productKey: key, name, caliber: null, quality: null, price, imageUrl: null, availability,
    });
    const renderRoutes = () =>
        render(
            <MemoryRouter initialEntries={['/mis-pedidos']}>
                <Routes>
                    <Route path="/mis-pedidos" element={<MyOrdersPage />} />
                    <Route path="/tienda/carrito" element={<p>PAGINA CARRITO</p>} />
                </Routes>
            </MemoryRouter>,
        );

    beforeEach(() => {
        useCartStore.getState().clear();
        localStorage.clear();
    });

    it('todo disponible: agrega al carrito con precio actual y navega al carrito', async () => {
        mocks.list.mockResolvedValue([KEYED('PED-R1', [['a', 'Manzana', 3], ['b', 'Pera', 2]])]);
        mocks.byKeys.mockResolvedValue([product('a', 'Manzana', 9.5), product('b', 'Pera', 3)]);
        renderRoutes();
        await userEvent.click(await screen.findByRole('button', { name: 'Repetir pedido' }));
        expect(await screen.findByText('PAGINA CARRITO')).toBeInTheDocument();
        expect(useCartStore.getState().items.map((i) => [i.productKey, i.qty, i.price])).toEqual([['a', 3, 9.5], ['b', 2, 3]]);
    });

    it('parcialmente disponible: se queda en la pagina, agrega lo disponible y lista lo no disponible por nombre', async () => {
        mocks.list.mockResolvedValue([KEYED('PED-R2', [['a', 'Manzana', 1], ['b', 'Pera', 2], ['c', 'Uva', 4]])]);
        mocks.byKeys.mockResolvedValue([product('a', 'Manzana', 9.5), product('b', 'Pera', 3, 'Agotado')]);
        renderRoutes();
        await userEvent.click(await screen.findByRole('button', { name: 'Repetir pedido' }));
        expect(await screen.findByText('2 productos ya no están disponibles: Pera, Uva')).toBeInTheDocument();
        expect(screen.getByText('Agregamos 1 producto a tu carrito.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver carrito' })).toHaveAttribute('href', '/tienda/carrito');
        expect(screen.queryByText('PAGINA CARRITO')).toBeNull();
        expect(useCartStore.getState().items.map((i) => i.productKey)).toEqual(['a']);
    });

    it('nada disponible: carrito intacto, mensaje de ninguno y lista completa, sin enlace al carrito', async () => {
        mocks.list.mockResolvedValue([KEYED('PED-R3', [['a', 'Manzana', 1], ['b', 'Pera', 2]])]);
        mocks.byKeys.mockResolvedValue([]);
        renderRoutes();
        await userEvent.click(await screen.findByRole('button', { name: 'Repetir pedido' }));
        expect(await screen.findByText('Ninguno de los productos de este pedido está disponible por ahora.')).toBeInTheDocument();
        expect(screen.getByText('2 productos ya no están disponibles: Manzana, Pera')).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Ver carrito' })).toBeNull();
        expect(useCartStore.getState().items).toEqual([]);
    });

    it('carrito casi lleno: informa los productos que no entraron por el tope', async () => {
        for (let i = 0; i < 29; i++) useCartStore.getState().add(product(`s${i}`, `S${i}`, 1));
        mocks.list.mockResolvedValue([KEYED('PED-R4', [['a', 'Manzana', 1], ['b', 'Pera', 1], ['c', 'Uva', 1]])]);
        mocks.byKeys.mockResolvedValue([product('a', 'Manzana', 1), product('b', 'Pera', 1), product('c', 'Uva', 1)]);
        renderRoutes();
        await userEvent.click(await screen.findByRole('button', { name: 'Repetir pedido' }));
        expect(await screen.findByText('No entraron al carrito por el límite de 30 productos: Pera, Uva')).toBeInTheDocument();
        expect(useCartStore.getState().items).toHaveLength(30);
    });

    it('si el catalogo falla: alerta de error y el carrito no cambia', async () => {
        mocks.list.mockResolvedValue([KEYED('PED-R5', [['a', 'Manzana', 1]])]);
        mocks.byKeys.mockRejectedValue(new StoreError('store.errors.generic'));
        renderRoutes();
        await userEvent.click(await screen.findByRole('button', { name: 'Repetir pedido' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Ocurrió un error inesperado');
        expect(useCartStore.getState().items).toEqual([]);
    });

    it('forma vieja del RPC (sin product_key): no hay boton Repetir pedido', async () => {
        mocks.list.mockResolvedValue([ORDER('PED-OLD', 'Approved', 20)]);
        renderRoutes();
        expect(await screen.findByText('Pedido PED-OLD')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Repetir pedido' })).toBeNull();
    });
});
