import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { i18nMock, makeDispatchOrder } from '../../dispatch/dispatchTestUtils';
import type { Customer } from '../../../../services/customerService';

vi.mock('react-i18next', () => i18nMock());

const access = { canView: true, isReady: true };
vi.mock('./useCustomersAccess', () => ({ useCustomersAccess: () => access }));

const getCustomerById = vi.fn();
vi.mock('../../../../services/customerService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/customerService')>()),
    customerService: { getCustomerById: (...a: unknown[]) => getCustomerById(...a) },
}));
const getCustomerSaleFacts = vi.fn();
const getCustomerOrderHistory = vi.fn();
vi.mock('../../../../services/orderService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/orderService')>()),
    orderService: {
        getCustomerSaleFacts: (...a: unknown[]) => getCustomerSaleFacts(...a),
        getCustomerOrderHistory: (...a: unknown[]) => getCustomerOrderHistory(...a),
    },
}));

const setCustomer = vi.fn();
vi.mock('../../../../store/orderStore', () => ({ useOrderStore: () => ({ setCustomer }) }));

vi.mock('./ProfileActionsMenu', () => ({
    ProfileActionsMenu: ({ onChanged }: { onChanged: () => void }) => <button onClick={onChanged}>stub-menu</button>,
}));
vi.mock('./ProfileWhatsappConsent', () => ({
    ProfileWhatsappConsent: ({ customerId }: { customerId: string }) => <div data-testid="wa-consent">{customerId}</div>,
}));
vi.mock('./CustomerOrderHistory', () => ({
    CustomerOrderHistory: (p: { orders: unknown[]; total: number; page: number; onPageChange: (n: number) => void }) => (
        <div data-testid="history">{p.orders.length}-{p.total}-p{p.page}<button onClick={() => p.onPageChange(2)}>next</button></div>
    ),
}));

import { CustomerProfileView } from './CustomerProfileView';

const ID = '11111111-1111-4111-8111-111111111111';
const customer = {
    id: ID, tenant_id: 'tenant-1', business_name: 'Tienda Don Pepe', status: 'activo', price_type: 'cliente',
    created_at: '2026-03-10T12:00:00.000Z', deleted_at: null, assigned_seller_id: null, contact_name: null, phone: null,
} as unknown as Customer;

const GoTo = ({ to }: { to: string }) => { const nav = useNavigate(); return <button onClick={() => nav(to)}>go-other</button>; };

const LocationProbe =() => <span data-testid="loc">{useLocation().pathname}</span>;

const renderAt = (path: string) => render(
    <MemoryRouter initialEntries={[path]}>
        <Routes>
            <Route path="/clientes" element={<div>lista-clientes</div>} />
            <Route path="/clientes/:id" element={<CustomerProfileView />} />
            <Route path="/catalogo" element={<div>catalogo</div>} />
        </Routes>
        <LocationProbe />
    </MemoryRouter>,
);

const facts = [
    { created_at: '2026-12-01T18:00:00.000Z', total_amount: 100 },
    { created_at: '2026-12-02T18:00:00.000Z', total_amount: 50 },
];

describe('CustomerProfileView', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        Object.assign(access, { canView: true, isReady: true });
        getCustomerById.mockResolvedValue(customer);
        getCustomerSaleFacts.mockResolvedValue(facts);
        getCustomerOrderHistory.mockResolvedValue({ data: [makeDispatchOrder()], count: 12 });
    });

    it('mientras se resuelven los permisos muestra esqueleto y no consulta nada', () => {
        access.isReady = false;
        renderAt(`/clientes/${ID}`);
        expect(screen.getByTestId('profile-skeleton')).toBeInTheDocument();
        expect(getCustomerById).not.toHaveBeenCalled();
    });

    it('sin permiso clientes.can_view muestra "no encontrado" y no consulta', () => {
        access.canView = false;
        renderAt(`/clientes/${ID}`);
        expect(screen.getByText('customerProfile.notFound.title')).toBeInTheDocument();
        expect(getCustomerById).not.toHaveBeenCalled();
    });

    it('id malformado muestra "no encontrado" sin enviar consulta de cliente', () => {
        renderAt('/clientes/no-es-uuid');
        expect(screen.getByText('customerProfile.notFound.title')).toBeInTheDocument();
        expect(getCustomerById).not.toHaveBeenCalled();
        expect(getCustomerSaleFacts).not.toHaveBeenCalled();
    });

    it('cliente inexistente o sin acceso (null): "no encontrado" con enlace a /clientes y sin KPIs ni historial', async () => {
        getCustomerById.mockResolvedValue(null);
        renderAt(`/clientes/${ID}`);
        await waitFor(() => expect(screen.getByText('customerProfile.notFound.title')).toBeInTheDocument());
        expect(getCustomerSaleFacts).not.toHaveBeenCalled();
        expect(getCustomerOrderHistory).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('link', { name: 'customerProfile.notFound.back' }));
        expect(screen.getByText('lista-clientes')).toBeInTheDocument();
    });

    it('monta el bloque de consentimiento de WhatsApp solo cuando el cliente existe', async () => {
        renderAt(`/clientes/${ID}`);
        await waitFor(() => expect(screen.getByTestId('wa-consent')).toHaveTextContent(ID));
    });

    it('cliente inexistente: no monta el bloque de consentimiento', async () => {
        getCustomerById.mockResolvedValue(null);
        renderAt(`/clientes/${ID}`);
        await waitFor(() => expect(screen.getByText('customerProfile.notFound.title')).toBeInTheDocument());
        expect(screen.queryByTestId('wa-consent')).not.toBeInTheDocument();
    });

    it('carga cliente, KPIs e historial y pasa la cadencia al encabezado', async () => {
        renderAt(`/clientes/${ID}`);
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Tienda Don Pepe' })).toBeInTheDocument());
        await waitFor(() => expect(screen.getByTestId('history')).toHaveTextContent('1-12-p1'));
        await waitFor(() => expect(screen.getByRole('group', { name: 'customerProfile.kpi.total.label' })).toBeInTheDocument());
        expect(getCustomerById).toHaveBeenCalledWith(ID);
        expect(getCustomerSaleFacts).toHaveBeenCalledWith(ID);
        expect(getCustomerOrderHistory).toHaveBeenCalledWith('tenant-1', ID, 1, 10);
    });

    it('error del cliente: error inline con reintentar que recarga', async () => {
        getCustomerById.mockRejectedValueOnce(new Error('x'));
        renderAt(`/clientes/${ID}`);
        const retry = await screen.findByRole('button', { name: 'home.error.retry' });
        fireEvent.click(retry);
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Tienda Don Pepe' })).toBeInTheDocument());
        expect(getCustomerById).toHaveBeenCalledTimes(2);
    });

    it('un error en KPIs no afecta al encabezado ni al historial', async () => {
        getCustomerSaleFacts.mockRejectedValue(new Error('x'));
        renderAt(`/clientes/${ID}`);
        await waitFor(() => expect(screen.getByRole('button', { name: 'home.error.retry' })).toBeInTheDocument());
        expect(screen.getByRole('heading', { name: 'Tienda Don Pepe' })).toBeInTheDocument();
        await waitFor(() => expect(screen.getByTestId('history')).toBeInTheDocument());
    });

    it('si el historial falla solo él muestra error con reintentar; encabezado y KPIs siguen visibles', async () => {
        getCustomerOrderHistory.mockRejectedValueOnce(new Error('x'));
        renderAt(`/clientes/${ID}`);
        await waitFor(() => expect(screen.getByRole('button', { name: 'home.error.retry' })).toBeInTheDocument());
        expect(screen.getByRole('heading', { name: 'Tienda Don Pepe' })).toBeInTheDocument();
        await waitFor(() => expect(screen.getByRole('group', { name: 'customerProfile.kpi.total.label' })).toBeInTheDocument());
        expect(screen.queryByTestId('history')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'home.error.retry' }));
        await waitFor(() => expect(screen.getByTestId('history')).toBeInTheDocument());
        expect(getCustomerOrderHistory).toHaveBeenCalledTimes(2);
    });

    it('al cambiar el :id con la vista montada vuelve a la página 1', async () => {
        const ID2 = '22222222-2222-4222-8222-222222222222';
        getCustomerById.mockImplementation((id: string) => Promise.resolve({ ...customer, id }));
        render(
            <MemoryRouter initialEntries={[`/clientes/${ID}`]}>
                <Routes>
                    <Route path="/clientes/:id" element={<><CustomerProfileView /><GoTo to={`/clientes/${ID2}`} /></>} />
                </Routes>
            </MemoryRouter>,
        );
        await waitFor(() => expect(screen.getByTestId('history')).toBeInTheDocument());
        fireEvent.click(screen.getByText('next'));
        await waitFor(() => expect(getCustomerOrderHistory).toHaveBeenCalledWith('tenant-1', ID, 2, 10));
        getCustomerOrderHistory.mockClear();
        fireEvent.click(screen.getByText('go-other'));
        await waitFor(() => expect(getCustomerOrderHistory).toHaveBeenCalledWith('tenant-1', ID2, 1, 10));
        expect(getCustomerOrderHistory).not.toHaveBeenCalledWith('tenant-1', ID2, 2, 10);
    });

    it('cambiar de página pide la siguiente al servicio', async () => {
        renderAt(`/clientes/${ID}`);
        await waitFor(() => expect(screen.getByTestId('history')).toBeInTheDocument());
        fireEvent.click(screen.getByText('next'));
        await waitFor(() => expect(getCustomerOrderHistory).toHaveBeenCalledWith('tenant-1', ID, 2, 10));
    });

    it('los cambios del menú de acciones recargan el cliente', async () => {
        renderAt(`/clientes/${ID}`);
        await waitFor(() => expect(screen.getByText('stub-menu')).toBeInTheDocument());
        fireEvent.click(screen.getByText('stub-menu'));
        await waitFor(() => expect(getCustomerById).toHaveBeenCalledTimes(2));
    });

    it('"Hacer pedido" selecciona al cliente y va al catálogo', async () => {
        renderAt(`/clientes/${ID}`);
        const btn = await screen.findByRole('button', { name: 'customerProfile.actions.newOrder' });
        fireEvent.click(btn);
        expect(setCustomer).toHaveBeenCalledWith(customer);
        expect(screen.getByTestId('loc')).toHaveTextContent('/catalogo');
    });
});
