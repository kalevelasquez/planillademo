/**
 * R3b (3.3): "Empezar a preparar" desde la lista usa useDispatchActions({ onStale: refreshAll }) y el gate real
 * `despacho.can_edit`. Los errores del servidor se muestran con textos i18n amigables, nunca con err.message crudo.
 * i18n mockeado (t devuelve la key): independiente de si otro archivo inicializo i18n real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { i18nMock } from '../dispatch/dispatchTestUtils';

const mocks = vi.hoisted(() => ({
    getOrders: vi.fn(),
    countTabCounts: vi.fn(),
    startPreparation: vi.fn(),
    getUsers: vi.fn(),
    navRefresh: vi.fn(),
    toast: vi.fn(),
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as Record<string, unknown>,
    access: {
        canApprove: false, canDispatch: true, canDispatchEdit: true, canDispatchCancel: false, isLoading: false,
    },
}));

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../utils/logger', () => ({ Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../../../services/orderService', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: {
        getOrders: mocks.getOrders,
        getAllOrders: vi.fn(),
        countTabCounts: mocks.countTabCounts,
        startPreparation: mocks.startPreparation,
    },
}));
vi.mock('../../../services/userService', () => ({ userService: { getUsers: mocks.getUsers } }));
vi.mock('../../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));
vi.mock('../../../store/navBadgesStore', () => ({
    useNavBadgesStore: (sel: (s: unknown) => unknown) => sel({ refresh: mocks.navRefresh }),
}));
vi.mock('../../../store/dispatcherStore', () => ({
    useDispatcherStore: () => ({ dispatchers: [], fetchDispatchers: vi.fn() }),
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../hooks/useCanApproveOrders', () => ({ useOrderApproval: () => mocks.access }));
vi.mock('./hooks/useOrderActions', () => ({
    useOrderActions: () => ({
        fetchingDetailId: null, isSendingWhatsAppId: null, pdfState: 'idle', pdfBlobUrl: null, pdfOrderNum: '',
        pdfCustomerName: null, handleViewOrder: vi.fn(), handleWhatsAppSend: vi.fn(), handleClosePDF: vi.fn(),
        handleDeleteOrder: vi.fn(), handleCancelOrder: vi.fn(), handleResendBodega: vi.fn(), handleDuplicateOrder: vi.fn(),
        confirmModal: { isOpen: false, title: '', message: '', confirmLabel: '', variant: 'primary', Icon: undefined, onConfirm: vi.fn() },
        closeConfirmModal: vi.fn(),
    }),
}));

import { OrderListView } from './OrderListView';
import { DispatchError, DispatchStaleError } from '../../../services/orderService';
import { makeOrder } from './list/orderListFixtures';

const APPROVED = makeOrder({ id: 'o1', order_number: 'PED-APR', status: 'Approved', origin: 'interno', channel: null, seller_id: 's1' });
const START = 'orders.list.actions.startPreparation';
const SEND_WA = 'orders.list.actions.sendWhatsApp';

const renderView = async () => {
    mocks.getOrders.mockResolvedValue({ data: [APPROVED], count: 1 });
    render(
        <MemoryRouter initialEntries={['/pedidos?tab=todos']}>
            <Routes><Route path="/pedidos" element={<OrderListView />} /></Routes>
        </MemoryRouter>
    );
    await waitFor(() => expect(screen.getAllByText('PED-APR').length).toBeGreaterThan(0));
};

const openMenu = async () => {
    await userEvent.click(screen.getAllByRole('button', { name: 'orders.list.actions.menu' })[0]);
};
const clickStart = async () => {
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: START }));
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.access = { canApprove: false, canDispatch: true, canDispatchEdit: true, canDispatchCancel: false, isLoading: false };
    mocks.countTabCounts.mockResolvedValue({ 'por-aprobar': 0, borrador: 0, aprobado: 1, 'en-preparacion': 0, entregado: 0, cancelado: 0, todos: 1 });
    mocks.getUsers.mockResolvedValue({ data: [] });
    mocks.startPreparation.mockResolvedValue(undefined);
});

describe('OrderListView - Empezar a preparar (R3b)', () => {
    it('gate real despacho.can_edit: con canDispatch (ver) pero sin canDispatchEdit no hay "Empezar a preparar" (el resto del menu sigue)', async () => {
        mocks.access = { ...mocks.access, canDispatchEdit: false };
        await renderView();
        await openMenu();
        expect(screen.queryByRole('menuitem', { name: START })).not.toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: SEND_WA })).toBeInTheDocument();
    });

    it('con canDispatchEdit llama a startPreparation(id) (sin userId), avisa y refresca la lista', async () => {
        await renderView();
        const before = mocks.getOrders.mock.calls.length;
        await clickStart();
        await waitFor(() => expect(mocks.startPreparation).toHaveBeenCalledWith('o1'));
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('dispatch.success_prep_started', 'success'));
        await waitFor(() => expect(mocks.getOrders.mock.calls.length).toBeGreaterThan(before));
    });

    it('WA001 (stale): toast i18n amigable (no texto crudo) y la lista se refresca', async () => {
        mocks.startPreparation.mockRejectedValue(new DispatchStaleError());
        await renderView();
        const before = mocks.getOrders.mock.calls.length;
        await clickStart();
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning'));
        await waitFor(() => expect(mocks.getOrders.mock.calls.length).toBeGreaterThan(before));
        expect(mocks.toast).not.toHaveBeenCalledWith('dispatch_stale', expect.anything());
    });

    it('42501 (sin permiso en el servidor): toast de permiso i18n, nunca err.message', async () => {
        mocks.startPreparation.mockRejectedValue(new DispatchError('forbidden', 'dispatch.errors.forbidden', 'permission denied for function'));
        await renderView();
        await clickStart();
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.forbidden', 'error'));
        expect(mocks.toast).not.toHaveBeenCalledWith('permission denied for function', expect.anything());
    });

    it('error inesperado: mensaje generico de la accion, no el crudo', async () => {
        mocks.startPreparation.mockRejectedValue(new Error('boom: connection reset'));
        await renderView();
        await clickStart();
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.start', 'error'));
        expect(mocks.toast).not.toHaveBeenCalledWith('boom: connection reset', expect.anything());
    });
});
