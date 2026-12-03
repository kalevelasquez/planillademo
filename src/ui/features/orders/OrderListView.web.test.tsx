import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
    getOrders: vi.fn(),
    toast: vi.fn(),
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as any,
    access: { canApprove: true, isLoading: false },
}));

vi.mock('../../../services/orderService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: { getOrders: mocks.getOrders, getAllOrders: vi.fn() },
}));
vi.mock('../../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));
vi.mock('../../../store/dispatcherStore', () => ({
    useDispatcherStore: () => ({ dispatchers: [], fetchDispatchers: vi.fn() }),
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../hooks/useCanApproveOrders', () => ({
    useOrderApproval: () => mocks.access,
    useCanApproveOrders: () => mocks.access.canApprove,
}));

import { OrderListView } from './OrderListView';

const ORDER = (over: Record<string, unknown> = {}) => ({
    id: 'o1', order_number: 'PED-1', created_at: '2026-12-02T10:00:00Z', status: 'Pending', origin: 'web',
    subtotal: 10, discount_type: null, discount_amount: 0, total_amount: 10, customer_id: 'c1',
    seller_id: null, handled_by: null, customers: { id: 'c1', business_name: 'Tienda Ana' }, user_profiles: null, creator: null,
    ...over,
});

const setRole = (role: string, canApprove: boolean) => {
    mocks.profile = { id: 'u1', tenant_id: 't1', role, roles: [role] };
    mocks.access = { canApprove, isLoading: false };
};

const renderList = async (order: any) => {
    mocks.getOrders.mockResolvedValue({ data: [order], count: 1 });
    render(<MemoryRouter><OrderListView /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByText('PED-1').length).toBeGreaterThan(0));
};

beforeEach(() => {
    vi.clearAllMocks();
    setRole('admin', true);
});

describe('OrderListView - chip Web y enlace a la bandeja (D2.3)', () => {
    it('muestra el chip "Web" solo en pedidos origin=web', async () => {
        await renderList(ORDER());
        expect(screen.getAllByText('Web').length).toBeGreaterThan(0);
    });

    it('un pedido interno NO muestra el chip Web', async () => {
        await renderList(ORDER({ origin: 'interno', status: 'Approved', seller_id: 'u1' }));
        expect(screen.queryByText('Web')).not.toBeInTheDocument();
    });

    it('con can_approve hay enlace a /pedidos/web', async () => {
        await renderList(ORDER());
        const link = screen.getByRole('link', { name: /Pedidos web pendientes/ });
        expect(link).toHaveAttribute('href', '/pedidos/web');
    });

    it.each([['vendedor'], ['despachador']])('%s (sin can_approve) NO ve el enlace', async (role) => {
        setRole(role, false);
        await renderList(ORDER());
        expect(screen.queryByRole('link', { name: /Pedidos web pendientes/ })).not.toBeInTheDocument();
    });
});

describe('OrderListView - web Pending oculta acciones (D2.6)', () => {
    it('admin: sin Duplicar, Reenviar, Eliminar, Cancelar ni WhatsApp; conserva Ver', async () => {
        await renderList(ORDER());
        expect(screen.queryAllByLabelText('Duplicar')).toHaveLength(0);
        expect(screen.queryAllByLabelText('Reenviar')).toHaveLength(0);
        expect(screen.queryAllByLabelText('Eliminar')).toHaveLength(0);
        expect(screen.queryAllByLabelText('Cancelar Pedido')).toHaveLength(0);
        expect(screen.queryByText('Duplicar')).not.toBeInTheDocument();
        expect(screen.queryByText('Cancelar')).not.toBeInTheDocument();
        expect(screen.queryByText('Eliminar')).not.toBeInTheDocument();
        expect(screen.queryByText('WhatsApp')).not.toBeInTheDocument();
        expect(screen.getAllByLabelText('Ver Detalles').length).toBeGreaterThan(0);
    });

    it('vendedor: tampoco ve acciones de modificar', async () => {
        setRole('vendedor', false);
        await renderList(ORDER());
        expect(screen.queryAllByLabelText('Duplicar')).toHaveLength(0);
        expect(screen.queryAllByLabelText('Reenviar')).toHaveLength(0);
        expect(screen.queryAllByLabelText('Eliminar')).toHaveLength(0);
    });
});

describe('OrderListView - regresion', () => {
    it('pedido interno Approved (admin): Duplicar, Reenviar y Cancelar siguen', async () => {
        await renderList(ORDER({ origin: 'interno', status: 'Approved', seller_id: 'u1' }));
        expect(screen.getAllByLabelText('Duplicar').length).toBeGreaterThan(0);
        expect(screen.getAllByLabelText('Reenviar').length).toBeGreaterThan(0);
        expect(screen.getAllByLabelText('Cancelar Pedido').length).toBeGreaterThan(0);
        expect(screen.getByText('WhatsApp')).toBeInTheDocument();
    });

    it('pedido web Approved (admin): acciones normales', async () => {
        await renderList(ORDER({ status: 'Approved' }));
        expect(screen.getAllByLabelText('Duplicar').length).toBeGreaterThan(0);
        expect(screen.getAllByLabelText('Cancelar Pedido').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Web').length).toBeGreaterThan(0);
    });
});

describe('OrderListView - chip WhatsApp (E4.2)', () => {
    it('channel whatsapp muestra el chip WhatsApp (ademas del chip Web)', async () => {
        await renderList(ORDER({ channel: 'whatsapp' }));
        expect(screen.getAllByTestId('channel-chip-whatsapp').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Web').length).toBeGreaterThan(0);
    });

    it.each([[{ channel: 'tienda' }], [{}], [{ channel: null }]])('sin channel whatsapp (%j) NO hay chip WhatsApp', async (over) => {
        await renderList(ORDER(over));
        expect(screen.queryByTestId('channel-chip-whatsapp')).not.toBeInTheDocument();
    });
});
