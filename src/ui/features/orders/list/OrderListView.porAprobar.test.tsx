import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
    getOrders: vi.fn(),
    countTabCounts: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    getUsers: vi.fn(),
    navRefresh: vi.fn(),
    toast: vi.fn(),
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as Record<string, unknown>,
    access: { canApprove: true, canDispatch: true, isLoading: false },
}));

vi.mock('../../../../services/orderService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/orderService')>()),
    orderService: {
        getOrders: mocks.getOrders,
        getAllOrders: vi.fn(),
        countTabCounts: mocks.countTabCounts,
        approveWebOrder: mocks.approve,
        rejectWebOrder: mocks.reject,
    },
}));
vi.mock('../../../../services/userService', () => ({ userService: { getUsers: mocks.getUsers } }));
vi.mock('../../../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));
vi.mock('../../../../store/navBadgesStore', () => ({
    useNavBadgesStore: (sel: (s: unknown) => unknown) => sel({ refresh: mocks.navRefresh }),
}));
vi.mock('../../../../store/dispatcherStore', () => ({
    useDispatcherStore: () => ({ dispatchers: [], fetchDispatchers: vi.fn() }),
}));
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../../hooks/useCanApproveOrders', () => ({ useOrderApproval: () => mocks.access }));

import { OrderListView } from '../OrderListView';
import { WebOrderError } from '../../../../services/orderService';
import { makeOrder } from './orderListFixtures';

const COUNTS = { 'por-aprobar': 1, borrador: 0, aprobado: 0, 'en-preparacion': 0, entregado: 0, cancelado: 0, todos: 1 };

const renderView = async () => {
    render(<MemoryRouter initialEntries={['/pedidos']}><OrderListView /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByText('PED-001').length).toBeGreaterThan(0));
};

/** Abre el menu "…" de la primera fila (la tabla desktop y la tarjeta movil conviven en el DOM; CSS decide). */
const openMenuAndPick = async (item: string) => {
    await userEvent.click(screen.getAllByRole('button', { name: 'Acciones del pedido' })[0]);
    await userEvent.click(screen.getByRole('menuitem', { name: item }));
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.profile = { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] };
    mocks.access = { canApprove: true, canDispatch: true, isLoading: false };
    mocks.getOrders.mockResolvedValue({ data: [makeOrder()], count: 1 });
    mocks.countTabCounts.mockResolvedValue(COUNTS);
    mocks.getUsers.mockResolvedValue({ data: [] });
});

describe('OrderListView - Por aprobar: carga', () => {
    it('con can_approve abre en Por aprobar: Pending, mas antiguo primero, con items', async () => {
        await renderView();
        expect(mocks.getOrders).toHaveBeenCalledWith(
            't1', 1, '', expect.objectContaining({ status: 'Pending', ascending: true, withItems: true }), 25
        );
        expect(screen.getByRole('tab', { name: /Por aprobar/ })).toHaveAttribute('aria-selected', 'true');
    });

    it('vacio de Por aprobar: mensaje del tab', async () => {
        mocks.getOrders.mockResolvedValue({ data: [], count: 0 });
        render(<MemoryRouter initialEntries={['/pedidos']}><OrderListView /></MemoryRouter>);
        expect(await screen.findByText('No hay pedidos por aprobar.')).toBeInTheDocument();
    });

    it('error al cargar: alerta con reintentar que vuelve a consultar', async () => {
        mocks.getOrders.mockRejectedValueOnce(new Error('boom'));
        render(<MemoryRouter initialEntries={['/pedidos']}><OrderListView /></MemoryRouter>);
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('No se pudieron cargar los pedidos.');
        await userEvent.click(within(alert).getByRole('button', { name: 'Reintentar' }));
        await waitFor(() => expect(screen.getAllByText('PED-001').length).toBeGreaterThan(0));
        expect(mocks.getOrders).toHaveBeenCalledTimes(2);
    });
});

describe('OrderListView - Por aprobar: aprobar (migrado de WebOrdersInbox)', () => {
    it('confirma, llama approve y refresca lista, conteos y badges', async () => {
        mocks.approve.mockResolvedValue('PED-001');
        await renderView();
        await openMenuAndPick('Aprobar');
        expect(mocks.approve).not.toHaveBeenCalled(); // pide confirmacion primero
        expect(screen.getByText('¿Aprobar pedido PED-001?')).toBeInTheDocument();
        const listCalls = mocks.getOrders.mock.calls.length;
        const countCalls = mocks.countTabCounts.mock.calls.length;
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(mocks.approve).toHaveBeenCalledWith('o1'));
        await waitFor(() => expect(mocks.getOrders.mock.calls.length).toBeGreaterThan(listCalls));
        await waitFor(() => expect(mocks.countTabCounts.mock.calls.length).toBeGreaterThan(countCalls));
        expect(mocks.navRefresh).toHaveBeenCalledWith({ tenantId: 't1', canPedidos: true, canDespacho: true });
        expect(mocks.toast).toHaveBeenCalledWith('Pedido PED-001 aprobado.', 'success');
    });

    it('tras aprobar, los conteos de los tabs se renderizan actualizados (Por aprobar baja, Aprobado sube)', async () => {
        mocks.approve.mockResolvedValue('PED-001');
        const base = { ...COUNTS, 'por-aprobar': 7, aprobado: 3, todos: 10 };
        mocks.countTabCounts
            .mockResolvedValueOnce(base)
            .mockResolvedValue({ ...base, 'por-aprobar': 6, aprobado: 4 });
        await renderView();
        await waitFor(() => expect(screen.getByRole('tab', { name: /Por aprobar/ })).toHaveTextContent('7'));
        expect(screen.getByRole('tab', { name: /Aprobado/ })).toHaveTextContent('3');

        await openMenuAndPick('Aprobar');
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

        await waitFor(() => expect(screen.getByRole('tab', { name: /Por aprobar/ })).toHaveTextContent('6'));
        expect(screen.getByRole('tab', { name: /Por aprobar/ })).not.toHaveTextContent('7');
        expect(screen.getByRole('tab', { name: /Aprobado/ })).toHaveTextContent('4');
        expect(screen.getByRole('tab', { name: /Aprobado/ })).not.toHaveTextContent('3');
    });

    it('stock insuficiente (WA002): el detalle del servidor queda en el modal y NO refresca', async () => {
        mocks.approve.mockRejectedValue(new WebOrderError('insufficient_stock', 'orders.web.insufficientStock', 'Pera lote L1: pedido 9, disponible 2'));
        await renderView();
        await openMenuAndPick('Aprobar');
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Stock insuficiente para aprobar el pedido');
        expect(alert).toHaveTextContent('Pera lote L1: pedido 9, disponible 2');
        expect(mocks.getOrders).toHaveBeenCalledTimes(1);
    });

    it('ya procesado (WA001): muestra el error y refresca la lista', async () => {
        mocks.approve.mockRejectedValue(new WebOrderError('invalid_status', 'orders.web.errors.invalid_status'));
        await renderView();
        await openMenuAndPick('Aprobar');
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('El pedido ya fue aprobado o rechazado.');
        await waitFor(() => expect(mocks.getOrders).toHaveBeenCalledTimes(2));
    });
});

describe('OrderListView - Por aprobar: rechazar (migrado de WebOrdersInbox)', () => {
    it('motivo en blanco: NO llama al servicio y muestra validacion', async () => {
        await renderView();
        await openMenuAndPick('Rechazar');
        await userEvent.type(screen.getByLabelText('Motivo del rechazo'), '   ');
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(mocks.reject).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toHaveTextContent('El motivo es obligatorio.');
    });

    it('con motivo: llama reject con id y motivo, y refresca', async () => {
        mocks.reject.mockResolvedValue(undefined);
        await renderView();
        await openMenuAndPick('Rechazar');
        await userEvent.type(screen.getByLabelText('Motivo del rechazo'), 'Sin stock');
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(mocks.reject).toHaveBeenCalledWith('o1', 'Sin stock'));
        await waitFor(() => expect(mocks.getOrders).toHaveBeenCalledTimes(2));
        expect(mocks.toast).toHaveBeenCalledWith('Pedido PED-001 rechazado.', 'success');
    });

    it('cancelar el modal no llama a nada', async () => {
        await renderView();
        await openMenuAndPick('Rechazar');
        await userEvent.click(within(document.body).getByRole('button', { name: 'Cancelar' }));
        expect(mocks.reject).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Motivo del rechazo')).not.toBeInTheDocument();
    });
});
