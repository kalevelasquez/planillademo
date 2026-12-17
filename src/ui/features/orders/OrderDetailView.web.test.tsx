import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
    getItems: vi.fn(),
    getById: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    toast: vi.fn(),
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as any,
    access: { canApprove: true, isLoading: false },
}));

vi.mock('../../../services/orderService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: {
        getOrderItems: mocks.getItems,
        getOrderById: mocks.getById,
        approveWebOrder: mocks.approve,
        rejectWebOrder: mocks.reject,
    },
}));
vi.mock('../../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));
vi.mock('../../../store/dispatcherStore', () => ({
    useDispatcherStore: () => ({ dispatchers: [], fetchDispatchers: vi.fn() }),
}));
vi.mock('../dispatch/useDispatchActions', () => ({
    useDispatchActions: () => ({ handleStartPreparation: vi.fn(), handleCompleteDelivery: vi.fn(), isProcessingId: null }),
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../hooks/useCanApproveOrders', () => ({
    useOrderApproval: () => mocks.access,
    useCanApproveOrders: () => mocks.access.canApprove,
}));

import { OrderDetailView } from './OrderDetailView';

const ORDER = (over: Record<string, unknown> = {}) => ({
    id: 'o1', order_number: 'PED-1', created_at: '2026-12-02T10:00:00Z', status: 'Pending', origin: 'web',
    subtotal: 10, discount_type: null, discount_amount: 0, total_amount: 10, customer_id: 'c1',
    seller_id: null, handled_by: null,
    customers: { id: 'c1', business_name: 'Tienda Ana' }, user_profiles: null, creator: null,
    ...over,
});

const setRole = (role: string, canApprove: boolean) => {
    mocks.profile = { id: 'u1', tenant_id: 't1', role, roles: [role] };
    mocks.access = { canApprove, isLoading: false };
};

const renderDetail = (order: any) =>
    render(<MemoryRouter><OrderDetailView order={order} onBack={vi.fn()} /></MemoryRouter>);

const waitLoaded = () => waitFor(() => expect(screen.getByText('PED-1')).toBeInTheDocument());

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getItems.mockResolvedValue([]);
    setRole('admin', true);
});

describe('OrderDetailView - web Pending (D2.6)', () => {
    it('admin con can_approve: solo Aprobar y Rechazar; sin Editar/Duplicar/Cancelar/Eliminar/WhatsApp', async () => {
        renderDetail(ORDER());
        await waitLoaded();
        expect(screen.getByRole('button', { name: 'Aprobar' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Rechazar' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
        expect(screen.queryByTitle('Más acciones')).not.toBeInTheDocument();
        expect(screen.queryByTitle('Enviar por WhatsApp')).not.toBeInTheDocument();
        expect(screen.queryByText('Duplicar')).not.toBeInTheDocument();
        expect(screen.queryByText('Cancelar')).not.toBeInTheDocument();
        expect(screen.queryByText('Eliminar')).not.toBeInTheDocument();
    });

    it.each([['vendedor'], ['despachador']])('%s (sin can_approve): solo lectura, sin ninguna accion de modificar', async (role) => {
        setRole(role, false);
        renderDetail(ORDER());
        await waitLoaded();
        expect(screen.queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Rechazar' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
        expect(screen.queryByTitle('Más acciones')).not.toBeInTheDocument();
        expect(screen.getByText(/solo puede aprobarlo o rechazarlo/)).toBeInTheDocument();
    });

    it('muestra la direccion propia del pedido; sin ella, la del cliente', async () => {
        const first = renderDetail(ORDER({
            delivery_address: 'Col. Escalón, casa 5',
            customers: { id: 'c1', business_name: 'Tienda Ana', address: 'Calle 1 #2' },
        }));
        await waitLoaded();
        expect(screen.getByText('Col. Escalón, casa 5')).toBeInTheDocument();
        expect(screen.queryByText(/Calle 1 #2/)).not.toBeInTheDocument();
        first.unmount();

        renderDetail(ORDER({ customers: { id: 'c1', business_name: 'Tienda Ana', address: 'Calle 1 #2', municipality: 'Santa Tecla' } }));
        await waitLoaded();
        expect(screen.getByText('Calle 1 #2, Santa Tecla')).toBeInTheDocument();
    });

    it('supervisor con can_approve tambien ve Aprobar/Rechazar', async () => {
        setRole('supervisor', true);
        renderDetail(ORDER());
        await waitLoaded();
        expect(screen.getByRole('button', { name: 'Aprobar' })).toBeInTheDocument();
    });

    it('Aprobar abre confirmacion y llama approveWebOrder', async () => {
        mocks.approve.mockResolvedValue('PED-1');
        renderDetail(ORDER());
        await waitLoaded();
        await userEvent.click(screen.getByRole('button', { name: 'Aprobar' }));
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(mocks.approve).toHaveBeenCalledWith('o1'));
    });

    it('Rechazar exige motivo', async () => {
        renderDetail(ORDER());
        await waitLoaded();
        await userEvent.click(screen.getByRole('button', { name: 'Rechazar' }));
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(mocks.reject).not.toHaveBeenCalled();
        await userEvent.type(screen.getByLabelText('Motivo del rechazo'), 'Sin stock');
        mocks.reject.mockResolvedValue(undefined);
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(mocks.reject).toHaveBeenCalledWith('o1', 'Sin stock'));
    });
});

describe('OrderDetailView - regresion (comportamiento actual intacto)', () => {
    it('pedido interno Approved (admin): Editar, Duplicar y Cancelar disponibles; sin Aprobar/Rechazar', async () => {
        renderDetail(ORDER({ origin: 'interno', status: 'Approved', seller_id: 'u1' }));
        await waitLoaded();
        expect(screen.getAllByRole('button', { name: 'Editar' }).length).toBeGreaterThan(0);
        expect(screen.queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument();
        await userEvent.click(screen.getByTitle('Más acciones'));
        expect(screen.getByText('Duplicar')).toBeInTheDocument();
        expect(screen.getByText('Cancelar')).toBeInTheDocument();
        expect(screen.getByTitle('Enviar por WhatsApp')).toBeInTheDocument();
    });

    it('pedido interno Pending legacy (admin): conserva acciones y NO muestra Aprobar/Rechazar', async () => {
        renderDetail(ORDER({ origin: 'interno', status: 'Pending', seller_id: 'u1' }));
        await waitLoaded();
        expect(screen.queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'Editar' }).length).toBeGreaterThan(0);
    });

    it('pedido web ya Approved: acciones normales, sin Aprobar/Rechazar', async () => {
        renderDetail(ORDER({ status: 'Approved' }));
        await waitLoaded();
        expect(screen.getAllByRole('button', { name: 'Editar' }).length).toBeGreaterThan(0);
        expect(screen.queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument();
        await userEvent.click(screen.getByTitle('Más acciones'));
        expect(screen.getByText('Duplicar')).toBeInTheDocument();
    });
});

describe('OrderDetailView - chip WhatsApp (E4.2)', () => {
    it('channel whatsapp muestra el chip y conserva Aprobar/Rechazar', async () => {
        renderDetail(ORDER({ channel: 'whatsapp' }));
        await waitLoaded();
        expect(screen.getByTestId('channel-chip-whatsapp')).toHaveTextContent('WhatsApp');
        expect(screen.getByRole('button', { name: 'Aprobar' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Rechazar' })).toBeInTheDocument();
    });

    it.each([[{ channel: 'tienda' }], [{}]])('sin channel whatsapp (%j) no hay chip', async (over) => {
        renderDetail(ORDER(over));
        await waitLoaded();
        expect(screen.queryByTestId('channel-chip-whatsapp')).not.toBeInTheDocument();
    });
});
