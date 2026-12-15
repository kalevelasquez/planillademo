/** Realtime del contenedor de Despacho (R3a, 3.5): un canal por tenant; cancelacion remota -> toast + refetch. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { i18nMock, makeDispatchOrder } from './dispatchTestUtils';

const mocks = vi.hoisted(() => {
    const handler: { current: ((p: { new: Record<string, unknown> }) => void) | null } = { current: null };
    const channel: { on: ReturnType<typeof vi.fn>; subscribe: ReturnType<typeof vi.fn> } = { on: vi.fn(), subscribe: vi.fn() };
    return { handler, channel, channelFn: vi.fn(), removeChannel: vi.fn(), toast: vi.fn() };
});

vi.mock('react-i18next', () => i18nMock());
vi.mock('./useDispatcherOptions', () => ({ useDispatcherOptions: () => ({ options: [] }) }));
vi.mock('../../../store/authStore', () => ({
    useAuthStore: () => ({ profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } }),
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../hooks/useCanApproveOrders', () => ({
    useOrderApproval: () => ({
        canApprove: false, canDispatch: true, canDispatchEdit: true, canDispatchCancel: true, isLoading: false,
    }),
}));
vi.mock('../../../services/authService', () => ({
    supabase: { channel: mocks.channelFn, removeChannel: mocks.removeChannel },
}));
vi.mock('../orders/hooks/useOrderActions', () => ({
    useOrderActions: () => ({
        pdfState: 'idle', pdfBlobUrl: null, pdfOrderNum: '', pdfCustomerName: null,
        handleViewOrder: vi.fn(), handleClosePDF: vi.fn(), fetchingDetailId: null,
    }),
}));

import { orderService } from '../../../services/orderService';
import { useNavBadgesStore } from '../../../store/navBadgesStore';
import { DispatcherDashboard } from './DispatcherDashboard';

const navRefetch = vi.fn().mockResolvedValue(undefined);

const Probe = () => <div data-testid="loc">{useLocation().search}</div>;

const columns = () => ({
    'por-preparar': { data: [makeDispatchOrder({ id: 'a1', order_number: 'PED-1-a1', customerName: 'Cli a1' })], count: 1, error: null },
    'en-preparacion': { data: [], count: 0, error: null },
    entregados: { data: [], count: 0, error: null },
});

let spy: ReturnType<typeof vi.spyOn>;
const mount = (url = '/despacho') => render(
    <MemoryRouter initialEntries={[url]}><DispatcherDashboard /><Probe /></MemoryRouter>
);

beforeEach(() => {
    vi.clearAllMocks();
    mocks.handler.current = null;
    mocks.channel.on.mockImplementation((_t: string, _f: unknown, cb: (p: { new: Record<string, unknown> }) => void) => {
        mocks.handler.current = cb;
        return mocks.channel;
    });
    mocks.channel.subscribe.mockReturnValue(mocks.channel);
    mocks.channelFn.mockReturnValue(mocks.channel);
    spy = vi.spyOn(orderService, 'getDispatchColumns').mockResolvedValue(columns() as never);
    vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(null);
    navRefetch.mockClear();
    useNavBadgesStore.setState({ refetch: navRefetch });
});
afterEach(() => vi.restoreAllMocks());

describe('DispatcherDashboard realtime', () => {
    it('subscribes ONE channel "dispatch-updates" filtering status=eq.Cancelled', async () => {
        mount();
        await screen.findByText('Cli a1');
        expect(mocks.channelFn).toHaveBeenCalledTimes(1);
        expect(mocks.channelFn).toHaveBeenCalledWith('dispatch-updates');
        expect(mocks.channel.on).toHaveBeenCalledWith(
            'postgres_changes',
            expect.objectContaining({ event: 'UPDATE', schema: 'public', table: 'orders', filter: 'status=eq.Cancelled' }),
            expect.any(Function)
        );
        expect(mocks.channel.subscribe).toHaveBeenCalled();
    });

    it('does not resubscribe when filters change (deps = tenantId only)', async () => {
        mount();
        await screen.findByText('Cli a1');
        fireEvent.change(screen.getByLabelText('dispatch.filters.order'), { target: { value: 'recientes' } });
        await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('?orden=recientes'));
        expect(mocks.channelFn).toHaveBeenCalledTimes(1);
        expect(mocks.removeChannel).not.toHaveBeenCalled();
    });

    it('a remote cancellation toasts with the folio and refetches the board', async () => {
        mount();
        await screen.findByText('Cli a1');
        const before = spy.mock.calls.length;

        act(() => mocks.handler.current?.({ new: { id: 'zzz', order_number: 'PED-009', tenant_id: 't1' } }));

        expect(mocks.toast).toHaveBeenCalledTimes(1);
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.realtime.cancelled|folio=PED-009', 'warning');
        await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(before));
        expect(navRefetch).toHaveBeenCalledTimes(1);
    });

    it('S3: a payload from ANOTHER tenant is ignored (no toast, no refetch, panel intact)', async () => {
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');
        const before = spy.mock.calls.length;

        act(() => mocks.handler.current?.({ new: { id: 'a1', order_number: 'PED-X', tenant_id: 'otro-tenant' } }));

        expect(mocks.toast).not.toHaveBeenCalled();
        expect(navRefetch).not.toHaveBeenCalled();
        expect(spy.mock.calls.length).toBe(before);
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(screen.getByTestId('loc').textContent).toBe('?pedido=a1');
    });

    it('cancelling the order that is OPEN closes the panel and removes pedido', async () => {
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');

        act(() => mocks.handler.current?.({ new: { id: 'a1', order_number: 'PED-1-a1', tenant_id: 't1' } }));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.getByTestId('loc').textContent).toBe('');
        expect(mocks.toast).toHaveBeenCalledWith('dispatch.realtime.cancelled|folio=PED-1-a1', 'warning');
    });

    it('cancelling ANOTHER order keeps the open panel', async () => {
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');

        act(() => mocks.handler.current?.({ new: { id: 'other', order_number: 'PED-1-zz', tenant_id: 't1' } }));

        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(screen.getByTestId('loc').textContent).toBe('?pedido=a1');
    });

    it('removes the channel on unmount', async () => {
        const { unmount } = mount();
        await screen.findByText('Cli a1');
        expect(mocks.removeChannel).not.toHaveBeenCalled();
        unmount();
        expect(mocks.removeChannel).toHaveBeenCalledWith(mocks.channel);
    });
});
