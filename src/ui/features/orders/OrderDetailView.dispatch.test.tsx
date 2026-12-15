/**
 * R3b (3.4): el detalle (vista Despacho) pasa `onStale: fetchOrderData` a useDispatchActions y ya no depende de
 * `profile.id` para preparar (el servidor deriva al usuario). i18n mockeado (t devuelve la key).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from '../dispatch/dispatchTestUtils';

const mocks = vi.hoisted(() => ({
    getItems: vi.fn(),
    getById: vi.fn(),
    toast: vi.fn(),
    startPrep: vi.fn(),
    dispatchOpts: { current: undefined as undefined | { onStale?: () => void | Promise<void> } },
    profile: { tenant_id: 't1', role: 'despachador', roles: ['despachador'] } as Record<string, unknown>,
}));

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../services/orderService', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: { getOrderItems: mocks.getItems, getOrderById: mocks.getById },
}));
vi.mock('../../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));
vi.mock('../../../store/dispatcherStore', () => ({
    useDispatcherStore: () => ({ dispatchers: [], fetchDispatchers: vi.fn() }),
}));
vi.mock('../dispatch/useDispatchActions', () => ({
    useDispatchActions: (opts?: { onStale?: () => void | Promise<void> }) => {
        mocks.dispatchOpts.current = opts;
        return { handleStartPreparation: mocks.startPrep, handleCompleteDelivery: vi.fn(), isProcessingId: null };
    },
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../hooks/useCanApproveOrders', () => ({
    useOrderApproval: () => ({ canApprove: false, canDispatch: true, canDispatchEdit: true, canDispatchCancel: false, isLoading: false }),
}));

import { OrderDetailView } from './OrderDetailView';

const ORDER = {
    id: 'o1', order_number: 'PED-1', created_at: '2026-12-02T10:00:00Z', status: 'Approved', origin: 'interno',
    subtotal: 10, discount_type: null, discount_amount: 0, total_amount: 10, customer_id: 'c1',
    seller_id: 's1', handled_by: null,
    customers: { id: 'c1', business_name: 'Tienda Ana' }, user_profiles: null, creator: null,
};

const renderDispatchDetail = async () => {
    render(<MemoryRouter><OrderDetailView order={ORDER as never} onBack={vi.fn()} isDispatchView /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('PED-1')).toBeInTheDocument());
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.dispatchOpts.current = undefined;
    mocks.getItems.mockResolvedValue([]);
    mocks.startPrep.mockResolvedValue(true);
});

describe('OrderDetailView - Despacho (R3b)', () => {
    it('onStale refresca los datos del detalle (fetchOrderData -> getOrderItems de nuevo)', async () => {
        await renderDispatchDetail();
        expect(mocks.dispatchOpts.current?.onStale).toBeTypeOf('function');
        const before = mocks.getItems.mock.calls.length;
        await mocks.dispatchOpts.current!.onStale!();
        await waitFor(() => expect(mocks.getItems.mock.calls.length).toBeGreaterThan(before));
    });

    it('Preparar llama a handleStartPreparation(id) aunque el perfil no traiga id (el servidor deriva al usuario)', async () => {
        await renderDispatchDetail();
        await userEvent.click(screen.getByRole('button', { name: 'orders.action_prepare' }));
        const buttons = screen.getAllByRole('button', { name: 'orders.action_prepare' });
        await userEvent.click(buttons[buttons.length - 1]);
        await waitFor(() => expect(mocks.startPrep).toHaveBeenCalledWith('o1'));
    });
});
