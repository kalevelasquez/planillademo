/**
 * Contenedor real de Despacho (R3a, tarea 3.4): URL <-> tablero <-> panel <-> acciones.
 * Reemplaza el cableado interino de 2.6 (mismos casos de URL, ahora contra `DispatcherDashboard`).
 * Mocks solo en la frontera: i18n (t devuelve la key), auth, toast, permisos, canal realtime y orderService.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { i18nMock, makeDispatchOrder } from './dispatchTestUtils';

const mocks = vi.hoisted(() => {
    const channel = { on: vi.fn(), subscribe: vi.fn() };
    return {
        channel,
        toast: vi.fn(),
        viewOrder: vi.fn(),
        canDispatch: { current: true },
        canEdit: { current: true },
        canCancel: { current: true },
        canApprove: { current: false },
        profile: { current: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as Record<string, unknown> },
    };
});

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../utils/logger', () => ({ Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('./useDispatcherOptions', () => ({
    useDispatcherOptions: () => ({ options: [{ id: 'u1', name: 'Claudia Guevara' }] }),
}));
vi.mock('../../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile.current }) }));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../hooks/useCanApproveOrders', () => ({
    useOrderApproval: () => ({
        canApprove: mocks.canApprove.current,
        canDispatch: mocks.canDispatch.current,
        canDispatchEdit: mocks.canEdit.current,
        canDispatchCancel: mocks.canCancel.current,
        isLoading: false,
    }),
}));
vi.mock('../../../services/authService', () => ({
    supabase: { channel: () => mocks.channel, removeChannel: vi.fn() },
}));
vi.mock('../orders/hooks/useOrderActions', () => ({
    useOrderActions: () => ({
        pdfState: 'idle', pdfBlobUrl: null, pdfOrderNum: '', pdfCustomerName: null,
        handleViewOrder: mocks.viewOrder, handleClosePDF: vi.fn(), fetchingDetailId: null,
    }),
}));

import { DispatchStaleError, orderService, type DispatchColumnResult } from '../../../services/orderService';
import { useNavBadgesStore } from '../../../store/navBadgesStore';
import { DispatcherDashboard } from './DispatcherDashboard';

const navRefetch = vi.fn().mockResolvedValue(undefined);

const Probe = () => {
    const loc = useLocation();
    const navType = useNavigationType();
    return <><div data-testid="loc">{loc.pathname + loc.search}</div><div data-testid="nav">{navType}</div></>;
};
const navType = () => screen.getByTestId('nav').textContent;

const col = (ids: string[], count: number, status = 'Approved'): DispatchColumnResult => ({
    data: ids.map(id => makeDispatchOrder({ id, status, order_number: `PED-1-${id}`, customerName: `Cli ${id}` })),
    count, error: null,
});
const result = () => ({
    'por-preparar': col(['a1', 'a2'], 14),
    'en-preparacion': col(['b1'], 1, 'In Preparation'),
    entregados: col(['c1'], 1, 'Delivered'),
});

const mount = (url: string) => render(
    <MemoryRouter initialEntries={[url]}><DispatcherDashboard /><Probe /></MemoryRouter>
);
const loc = () => screen.getByTestId('loc').textContent;
const lastQueries = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.at(-1)![2] as {
    column: string; ascending: boolean; limit: number; filters: { handledBy?: string; dateFrom?: string };
}[];
const cardOf = (column: string, index = 0) =>
    within(screen.getByTestId(`dispatch-column-${column}`)).getAllByTestId('dispatch-card')[index];
const openCardMenu = (column: string, index = 0) =>
    fireEvent.click(within(cardOf(column, index)).getByRole('button', { name: 'dispatch.card.menu' }));

let spy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    vi.clearAllMocks();
    mocks.profile.current = { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] };
    mocks.canDispatch.current = true;
    mocks.canEdit.current = true;
    mocks.canCancel.current = true;
    mocks.canApprove.current = false;
    mocks.channel.on.mockReturnValue(mocks.channel);
    mocks.channel.subscribe.mockReturnValue(mocks.channel);
    spy = vi.spyOn(orderService, 'getDispatchColumns').mockResolvedValue(result() as never);
    vi.spyOn(orderService, 'startPreparation').mockResolvedValue(undefined);
    vi.spyOn(orderService, 'completeDelivery').mockResolvedValue(undefined);
    vi.spyOn(orderService, 'cancelDispatchOrder').mockResolvedValue(undefined);
    vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(null);
    vi.spyOn(orderService, 'assignDispatcher').mockResolvedValue([{ id: 'a1', ok: true, code: null, order_number: 'PED-1-a1' }] as never);
    navRefetch.mockClear();
    useNavBadgesStore.setState({ refetch: navRefetch });
});
afterEach(() => vi.restoreAllMocks());

describe('DispatcherDashboard container - layout', () => {
    it('header (eyebrow, title, subtitle) and the three columns with REAL counters', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        expect(screen.getByText('dispatch.board.eyebrow')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'dispatch.board.title' })).toBeInTheDocument();
        expect(screen.getByText('dispatch.board.subtitle')).toBeInTheDocument();
        expect(screen.getByTestId('dispatch-count-por-preparar')).toHaveTextContent('14');
        expect(screen.getByTestId('dispatch-count-en-preparacion')).toHaveTextContent('1');
        expect(screen.getByTestId('dispatch-count-entregados')).toHaveTextContent('1');
    });

    it('there is no route-sheet print button and no panel until a card is opened', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        expect(screen.queryByText(/hoja de ruta/i)).not.toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});

describe('DispatcherDashboard container - URL state', () => {
    it('restores filters from the URL into the query and the toolbar', async () => {
        mount('/despacho?q=Maria&orden=recientes&despachador=u1&desde=2026-12-01');
        await screen.findByText('Cli a1');
        expect(spy.mock.calls[0][1]).toBe('Maria');
        const por = lastQueries(spy).find(c => c.column === 'por-preparar')!;
        expect(por.ascending).toBe(false);
        expect(por.filters.handledBy).toBe('u1');
        expect(por.filters.dateFrom).toBe('2026-12-01');
        expect((screen.getByPlaceholderText('dispatch.filters.search') as HTMLInputElement).value).toBe('Maria');
        expect((screen.getByLabelText('dispatch.filters.order') as HTMLSelectElement).value).toBe('recientes');
        expect((screen.getByLabelText('dispatch.filters.dispatcher') as HTMLSelectElement).value).toBe('u1');
    });

    it('invalid params fall back to defaults without crashing', async () => {
        mount('/despacho?orden=zzz&tab=foo&desde=nope');
        await screen.findByText('Cli a1');
        expect(lastQueries(spy).find(c => c.column === 'por-preparar')!.ascending).toBe(true);
        expect(lastQueries(spy).find(c => c.column === 'por-preparar')!.filters.dateFrom).toBeUndefined();
    });

    it('writes filters to the URL and omits defaults when they are restored', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        fireEvent.change(screen.getByLabelText('dispatch.filters.order'), { target: { value: 'recientes' } });
        await waitFor(() => expect(loc()).toBe('/despacho?orden=recientes'));
        fireEvent.change(screen.getByLabelText('dispatch.filters.order'), { target: { value: 'antiguos' } });
        await waitFor(() => expect(loc()).toBe('/despacho'));
    });

    it('"Sin despachador" goes to the URL and every column query', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        fireEvent.change(screen.getByLabelText('dispatch.filters.dispatcher'), { target: { value: 'none' } });
        await waitFor(() => expect(loc()).toBe('/despacho?despachador=none'));
        await waitFor(() => expect(lastQueries(spy).every(c => c.filters.handledBy === 'none')).toBe(true));
    });

    it('debounced search lands in the URL as q', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        fireEvent.change(screen.getByPlaceholderText('dispatch.filters.search'), { target: { value: 'Ma' } });
        await waitFor(() => expect(loc()).toBe('/despacho?q=Ma'));
    });

    it('opening a card sets pedido (keeping other params); closing the panel removes it', async () => {
        mount('/despacho?q=Cli');
        fireEvent.click(await screen.findByText('Cli a2'));
        await waitFor(() => expect(loc()).toBe('/despacho?q=Cli&pedido=a2'));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Cli a2')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.panel.close' }));
        await waitFor(() => expect(loc()).toBe('/despacho?q=Cli'));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('load more asks ONLY that column for the next page', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        spy.mockClear();
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.board.more|count=12' }));
        await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
        expect(lastQueries(spy).map(q => [q.column, q.limit])).toEqual([['por-preparar', 20]]);
    });
});

describe('DispatcherDashboard container - verify fixes (W5/W6/W7)', () => {
    it('W5: a debounced search does not overwrite a filter changed inside the debounce window', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        fireEvent.change(screen.getByPlaceholderText('dispatch.filters.search'), { target: { value: 'Ma' } });
        fireEvent.change(screen.getByLabelText('dispatch.filters.order'), { target: { value: 'recientes' } });
        await waitFor(() => expect(loc()).toContain('q=Ma'));
        expect(loc()).toContain('orden=recientes');
    });

    it('W5: opening a panel inside the debounce window survives the search timer', async () => {
        mount('/despacho');
        fireEvent.change(await screen.findByPlaceholderText('dispatch.filters.search'), { target: { value: 'Ma' } });
        fireEvent.click(await screen.findByText('Cli a2'));
        await waitFor(() => expect(loc()).toContain('q=Ma'));
        expect(loc()).toContain('pedido=a2');
    });

    it('W6: the panel primary stays disabled until the post-action refetch resolves', async () => {
        let release!: (v: unknown) => void;
        mount('/despacho?pedido=a1');
        const dialog = await screen.findByRole('dialog');
        spy.mockImplementationOnce(() => new Promise(res => { release = res; }) as never);
        fireEvent.click(within(dialog).getByRole('button', { name: /dispatch\.actions\.startPreparation/ }));
        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(orderService.startPreparation).toHaveBeenCalledWith('a1'));
        await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));

        const primary = within(screen.getByRole('dialog')).getByRole('button', { name: /dispatch\.actions\.startPreparation/ });
        expect(primary).toBeDisabled();

        release(result());
        await waitFor(() => expect(
            within(screen.getByRole('dialog')).getByRole('button', { name: /dispatch\.actions\.startPreparation/ })
        ).toBeEnabled());
    });

    it('W7: the debounced search uses history REPLACE', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        fireEvent.change(screen.getByPlaceholderText('dispatch.filters.search'), { target: { value: 'Ma' } });
        await waitFor(() => expect(loc()).toBe('/despacho?q=Ma'));
        expect(navType()).toBe('REPLACE');
    });

    it('W7: opening a panel PUSHes, closing it REPLACEs (Back does not reopen it)', async () => {
        mount('/despacho');
        fireEvent.click(await screen.findByText('Cli a2'));
        await waitFor(() => expect(loc()).toBe('/despacho?pedido=a2'));
        expect(navType()).toBe('PUSH');
        fireEvent.click(await screen.findByRole('button', { name: 'dispatch.panel.close' }));
        await waitFor(() => expect(loc()).toBe('/despacho'));
        expect(navType()).toBe('REPLACE');
    });

    it('W7: changing another filter still PUSHes', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        fireEvent.change(screen.getByLabelText('dispatch.filters.order'), { target: { value: 'recientes' } });
        await waitFor(() => expect(loc()).toBe('/despacho?orden=recientes'));
        expect(navType()).toBe('PUSH');
    });
});

describe('DispatcherDashboard container - deep link', () => {
    it('?pedido=<id> of a loaded card opens the panel without an extra fetch', async () => {
        mount('/despacho?pedido=a2');
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Cli a2')).toBeInTheDocument();
        expect(orderService.getDispatchOrder).not.toHaveBeenCalled();
    });

    it('?pedido=<id> beyond the loaded cards fetches that order and opens the panel', async () => {
        vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(
            makeDispatchOrder({ id: 'far', order_number: 'PED-1-far', customerName: 'Cliente Lejano' })
        );
        mount('/despacho?pedido=far');
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Cliente Lejano')).toBeInTheDocument();
        expect(orderService.getDispatchOrder).toHaveBeenCalledWith('far', 't1');
    });

    it('a Cancelled order opens read-only (no workflow actions)', async () => {
        vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(
            makeDispatchOrder({ id: 'x', status: 'Cancelled', customerName: 'Cliente Cancelado' })
        );
        mount('/despacho?pedido=x');
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Cliente Cancelado')).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: /startPreparation|confirmDelivery/ })).not.toBeInTheDocument();
    });

    it('unknown pedido: info toast and pedido removed from the URL', async () => {
        mount('/despacho?pedido=nope&q=Cli');
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('dispatch.panel.notFound', 'info'));
        await waitFor(() => expect(loc()).toBe('/despacho?q=Cli'));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});

describe('DispatcherDashboard container - actions', () => {
    it('card menu "Empezar a preparar" keeps a ConfirmModal, then calls the service and refetches', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        openCardMenu('por-preparar');
        fireEvent.click(screen.getByRole('menuitem', { name: 'dispatch.actions.startPreparation' }));

        expect(screen.getByText('dispatch.modal_start_prep_title|folio=PED-1-a1')).toBeInTheDocument();
        expect(orderService.startPreparation).not.toHaveBeenCalled();
        const before = spy.mock.calls.length;

        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(orderService.startPreparation).toHaveBeenCalledWith('a1'));
        await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(before));
        expect(screen.queryByText('dispatch.modal_start_prep_title|folio=PED-1-a1')).not.toBeInTheDocument();
    });

    it('dismissing the ConfirmModal does not call the service', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        openCardMenu('por-preparar');
        fireEvent.click(screen.getByRole('menuitem', { name: 'dispatch.actions.startPreparation' }));
        fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
        expect(orderService.startPreparation).not.toHaveBeenCalled();
        expect(screen.queryByText('dispatch.modal_start_prep_title|folio=PED-1-a1')).not.toBeInTheDocument();
    });

    it('In Preparation: "Confirmar entrega" is the first menu option and confirms through a modal', async () => {
        mount('/despacho');
        await screen.findByText('Cli b1');
        openCardMenu('en-preparacion');
        expect(screen.getAllByRole('menuitem')[0]).toHaveTextContent('dispatch.actions.confirmDelivery');
        fireEvent.click(screen.getAllByRole('menuitem')[0]);
        expect(screen.getByText('dispatch.modal_deliver_title|folio=PED-1-b1')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(orderService.completeDelivery).toHaveBeenCalledWith('b1'));
        await waitFor(() => expect(navRefetch).toHaveBeenCalledTimes(1));
    });

    it('a failed action does NOT refresh the sidebar badge', async () => {
        vi.spyOn(orderService, 'completeDelivery').mockRejectedValue(new Error('boom'));
        mount('/despacho');
        await screen.findByText('Cli b1');
        openCardMenu('en-preparacion');
        fireEvent.click(screen.getAllByRole('menuitem')[0]);
        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(orderService.completeDelivery).toHaveBeenCalled());
        await waitFor(() => expect(screen.queryByText('dispatch.modal_deliver_title|folio=PED-1-b1')).not.toBeInTheDocument());
        expect(navRefetch).not.toHaveBeenCalled();
    });

    it('panel primary "Empezar a preparar" goes through the same ConfirmModal', async () => {
        mount('/despacho?pedido=a1');
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: /dispatch\.actions\.startPreparation/ }));
        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(orderService.startPreparation).toHaveBeenCalledWith('a1'));
    });

    it('admin cancels via ConfirmModal; cancelling the OPEN order closes the panel', async () => {
        mount('/despacho?pedido=a1');
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'dispatch.panel.menu' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'dispatch.actions.cancel' }));
        expect(orderService.cancelDispatchOrder).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(orderService.cancelDispatchOrder).toHaveBeenCalledWith('a1'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(loc()).toBe('/despacho');
    });

    it('cancel is gated by despacho.can_delete (canDispatchCancel), NOT by the role name', async () => {
        mocks.canCancel.current = false;
        // un admin por nombre de rol pero sin el permiso del servidor: no ve Cancelar
        mount('/despacho');
        await screen.findByText('Cli a1');
        openCardMenu('por-preparar');
        expect(screen.getByRole('menuitem', { name: 'dispatch.actions.startPreparation' })).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'dispatch.actions.cancel' })).not.toBeInTheDocument();
    });

    it('a user with canDispatchCancel sees Cancelar whatever the role name is', async () => {
        mocks.profile.current = { id: 'u1', tenant_id: 't1', role: 'despachador', roles: ['despachador'] };
        mount('/despacho');
        await screen.findByText('Cli a1');
        openCardMenu('por-preparar');
        expect(screen.getByRole('menuitem', { name: 'dispatch.actions.cancel' })).toBeInTheDocument();
    });

    it('without despacho.can_edit (view-only) the workflow actions are hidden even with canDispatch (view)', async () => {
        mocks.canDispatch.current = true;
        mocks.canEdit.current = false;
        mount('/despacho');
        await screen.findByText('Cli a1');
        openCardMenu('por-preparar');
        expect(screen.queryByRole('menuitem', { name: 'dispatch.actions.startPreparation' })).not.toBeInTheDocument();
    });

    it('stale write: warning toast and the board is refetched', async () => {
        vi.spyOn(orderService, 'startPreparation').mockRejectedValue(new DispatchStaleError());
        mount('/despacho');
        await screen.findByText('Cli a1');
        openCardMenu('por-preparar');
        fireEvent.click(screen.getByRole('menuitem', { name: 'dispatch.actions.startPreparation' }));
        const before = spy.mock.calls.length;
        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning'));
        await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(before));
    });

    it('"Ver PDF" opens the PDF preview flow with the order', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        openCardMenu('por-preparar');
        fireEvent.click(screen.getByRole('menuitem', { name: 'dispatch.actions.viewPdf' }));
        expect(mocks.viewOrder).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
    });

    it('"Ver detalle" navigates to the order detail', async () => {
        mount('/despacho');
        await screen.findByText('Cli a1');
        openCardMenu('por-preparar');
        fireEvent.click(screen.getByRole('menuitem', { name: 'dispatch.actions.viewDetail' }));
        await waitFor(() => expect(loc()).toBe('/despacho/a1'));
    });
});

describe('DispatcherDashboard container - assign dispatcher (R3b)', () => {
    const select = () => within(screen.getByRole('dialog')).queryByRole('combobox', { name: 'dispatch.panel.assignLabel' });

    it('canApprove (pedidos.approve) + Approved order: the panel offers the dispatcher select', async () => {
        mocks.canApprove.current = true;
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');
        expect(select()).toBeInTheDocument();
    });

    it('without pedidos.approve (despachador): read-only, no select', async () => {
        mocks.canApprove.current = false;
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');
        expect(select()).not.toBeInTheDocument();
    });

    it('choosing a dispatcher calls assignDispatcher([id], dispatcher) and then refetches the board (not optimistic)', async () => {
        mocks.canApprove.current = true;
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');
        const before = spy.mock.calls.length;
        fireEvent.change(select()!, { target: { value: 'u1' } });
        await waitFor(() => expect(orderService.assignDispatcher).toHaveBeenCalledWith(['a1'], 'u1'));
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('dispatch.success_assigned', 'success'));
        await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(before));
    });

    it('"Sin despachador" sends null', async () => {
        mocks.canApprove.current = true;
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');
        fireEvent.change(select()!, { target: { value: 'u1' } });
        await waitFor(() => expect(orderService.assignDispatcher).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(select()).not.toBeDisabled());
        fireEvent.change(select()!, { target: { value: '' } });
        await waitFor(() => expect(orderService.assignDispatcher).toHaveBeenLastCalledWith(['a1'], null));
    });

    it('the select is disabled while the RPC runs', async () => {
        mocks.canApprove.current = true;
        let release!: (v: unknown) => void;
        vi.spyOn(orderService, 'assignDispatcher').mockImplementation(() => new Promise(res => { release = res; }) as never);
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');
        fireEvent.change(select()!, { target: { value: 'u1' } });
        await waitFor(() => expect(select()).toBeDisabled());
        release([{ id: 'a1', ok: true, code: null, order_number: 'x' }]);
        await waitFor(() => expect(select()).not.toBeDisabled());
    });

    it('stale on assign (WA001): neutral stale toast and the board is refetched', async () => {
        mocks.canApprove.current = true;
        vi.spyOn(orderService, 'assignDispatcher').mockRejectedValue(new DispatchStaleError());
        mount('/despacho?pedido=a1');
        await screen.findByRole('dialog');
        const before = spy.mock.calls.length;
        fireEvent.change(select()!, { target: { value: 'u1' } });
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('dispatch.errors.stale', 'warning'));
        await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(before));
    });
});
