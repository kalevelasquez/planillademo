/**
 * CARACTERIZACION de Despacho (R3a, tarea 1.1; migrada en 3.7 al contenedor reescrito).
 *
 * Congela los comportamientos que DEBEN sobrevivir al rediseno. Se escribio verde sobre la tabla vieja
 * (`fetchOrdersForDispatch`) y se migro cambiando solo los puntos aislados `loadOrders` / `lastListCall`
 * (la lista ahora llega por `getDispatchColumns`) mas la forma de disparar cada accion (ahora desde el menu
 * "..." de la tarjeta, no desde botones de fila; los textos se comprueban por key con el mock de i18n).
 * Los mocks viven SOLO en la frontera: `orderService`, `supabase.channel`, toast, auth, permiso de despacho
 * y el hook del visor PDF.
 *
 * Comportamientos de la TABLA descartados A PROPOSITO (no se migran):
 *  - orden por columna (handleSort), paginacion de 20 por pagina, fila expandible (acordeon),
 *  - chips de filtro por estado (Todos/Aprobado/...), y
 *  - el folio como enlace a `/despacho/:id` (ahora la tarjeta abre el panel lateral; "Ver detalle" sigue en el menu).
 *
 * Decision de usuario (2026-12-15): "Empezar a preparar" CONSERVA un ConfirmModal (caso a).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from './dispatchTestUtils';

const mocks = vi.hoisted(() => {
    const handlers: { current: ((payload: { new: Record<string, unknown> }) => void) | null } = { current: null };
    const channel: { on: ReturnType<typeof vi.fn>; subscribe: ReturnType<typeof vi.fn> } = {
        on: vi.fn(),
        subscribe: vi.fn(),
    };
    return {
        handlers,
        channel,
        channelFn: vi.fn(),
        removeChannel: vi.fn(),
        getDispatchColumns: vi.fn(),
        getDispatchOrder: vi.fn(),
        startPreparation: vi.fn(),
        completeDelivery: vi.fn(),
        cancelDispatchOrder: vi.fn(),
        toast: vi.fn(),
        viewOrder: vi.fn(),
        profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as Record<string, unknown>,
    };
});

vi.mock('react-i18next', () => i18nMock());
vi.mock('./useDispatcherOptions', () => ({ useDispatcherOptions: () => ({ options: [] }) }));
// R3b: cancelar sale de la matriz (despacho.can_delete), no del nombre del rol. Se simula la matriz del seed:
// admin/supervisor pueden borrar, despachador no.
vi.mock('../../../hooks/useCanApproveOrders', () => ({
    useOrderApproval: () => ({
        canApprove: false,
        canDispatch: true,
        canDispatchEdit: true,
        canDispatchCancel: (mocks.profile.roles as string[]).some(r => r === 'admin' || r === 'supervisor'),
        isLoading: false,
    }),
}));
vi.mock('../../../services/orderService', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: {
        getDispatchColumns: mocks.getDispatchColumns,
        getDispatchOrder: mocks.getDispatchOrder,
        startPreparation: mocks.startPreparation,
        completeDelivery: mocks.completeDelivery,
        cancelDispatchOrder: mocks.cancelDispatchOrder,
    },
}));
vi.mock('../../../services/authService', () => ({
    supabase: { channel: mocks.channelFn, removeChannel: mocks.removeChannel },
}));
vi.mock('../../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../orders/hooks/useOrderActions', () => ({
    useOrderActions: () => ({
        pdfState: 'idle',
        pdfBlobUrl: null,
        pdfOrderNum: '',
        pdfCustomerName: null,
        handleViewOrder: mocks.viewOrder,
        handleClosePDF: vi.fn(),
        fetchingDetailId: null,
    }),
}));

import { DispatcherDashboard } from './DispatcherDashboard';

const order = (id: string, number: string, status: string) => ({
    id,
    order_number: number,
    created_at: '2026-12-10T15:30:00Z',
    status,
    customers: { id: 'c1', business_name: 'Cliente Uno' },
    creator: { full_name: 'Vera Vendedora' },
    dispatcher: null,
    order_items: [],
});

const APPROVED = order('o1', 'PED-001', 'Approved');
const IN_PREP = order('o2', 'PED-002', 'In Preparation');
const DELIVERED = order('o3', 'PED-003', 'Delivered');

const setProfile = (role: string, roles: string[] = [role]) => {
    mocks.profile = { id: 'u1', tenant_id: 't1', role, roles };
};

/** Punto unico migrado en 3.7: como se entrega la lista al tablero (3 columnas por estado). */
const loadOrders = (orders: { status: string }[]) => {
    const by = (status: string) => {
        const data = orders.filter(o => o.status === status);
        return { data, count: data.length, error: null };
    };
    mocks.getDispatchColumns.mockResolvedValue({
        'por-preparar': by('Approved'),
        'en-preparacion': by('In Preparation'),
        entregados: by('Delivered'),
    });
};

/** Punto unico migrado en 3.7: normaliza la ultima consulta de lista que llego al servicio. */
const lastListCall = () => {
    const [tenantId, search, queries] = mocks.getDispatchColumns.mock.calls.at(-1) as [
        string, string, { filters: { dateFrom?: string; dateTo?: string } }[]
    ];
    return { tenantId, search, dateFrom: queries[0].filters.dateFrom, dateTo: queries[0].filters.dateTo };
};

const renderDashboard = async (orders: { status: string }[], waitForText = 'Cliente Uno') => {
    loadOrders(orders);
    render(
        <MemoryRouter initialEntries={['/despacho']}>
            <DispatcherDashboard />
        </MemoryRouter>
    );
    await waitFor(() => expect(screen.getAllByText(waitForText).length).toBeGreaterThan(0));
};

/** Abre el menu "..." de la primera tarjeta y devuelve los items disponibles. */
const openMenu = () => {
    fireEvent.click(screen.getAllByRole('button', { name: 'dispatch.card.menu' })[0]);
    return screen.getAllByRole('menuitem');
};
const menuItem = (key: string) => screen.queryByRole('menuitem', { name: key });

beforeEach(() => {
    vi.clearAllMocks();
    setProfile('admin');
    mocks.handlers.current = null;
    mocks.channel.on.mockImplementation(
        (_type: string, _filter: unknown, cb: (p: { new: Record<string, unknown> }) => void) => {
            mocks.handlers.current = cb;
            return mocks.channel;
        }
    );
    mocks.channel.subscribe.mockReturnValue(mocks.channel);
    mocks.channelFn.mockReturnValue(mocks.channel);
    mocks.startPreparation.mockResolvedValue(undefined);
    mocks.completeDelivery.mockResolvedValue(undefined);
    mocks.cancelDispatchOrder.mockResolvedValue(undefined);
    mocks.getDispatchOrder.mockResolvedValue(null);
});

describe('Despacho (caracterizacion) - empezar a preparar', () => {
    it('Empezar a preparar abre un ConfirmModal y al confirmar llama startPreparation(id)', async () => {
        await renderDashboard([APPROVED]);
        openMenu();
        fireEvent.click(menuItem('dispatch.actions.startPreparation')!);

        expect(screen.getByText('dispatch.modal_start_prep_title|folio=PED-001')).toBeInTheDocument();
        expect(mocks.startPreparation).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(mocks.startPreparation).toHaveBeenCalledWith('o1'));
    });

    it('descartar el modal NO llama al servicio', async () => {
        setProfile('despachador');
        await renderDashboard([APPROVED]);
        openMenu();
        fireEvent.click(menuItem('dispatch.actions.startPreparation')!);
        fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));

        expect(screen.queryByText('dispatch.modal_start_prep_title|folio=PED-001')).not.toBeInTheDocument();
        expect(mocks.startPreparation).not.toHaveBeenCalled();
    });
});

describe('Despacho (caracterizacion) - confirmar entrega', () => {
    it('Confirmar entrega abre ConfirmModal y al confirmar llama completeDelivery(id)', async () => {
        await renderDashboard([IN_PREP]);
        openMenu();
        fireEvent.click(menuItem('dispatch.actions.confirmDelivery')!);

        expect(screen.getByText('dispatch.modal_deliver_title|folio=PED-002')).toBeInTheDocument();
        expect(mocks.completeDelivery).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(mocks.completeDelivery).toHaveBeenCalledWith('o2'));
    });

    it('un pedido Entregado no ofrece empezar a preparar ni confirmar entrega', async () => {
        await renderDashboard([DELIVERED]);
        openMenu();
        expect(menuItem('dispatch.actions.startPreparation')).not.toBeInTheDocument();
        expect(menuItem('dispatch.actions.confirmDelivery')).not.toBeInTheDocument();
    });
});

describe('Despacho (caracterizacion) - cancelar', () => {
    it('admin ve Cancelar en Aprobado y confirma -> cancelDispatchOrder(id)', async () => {
        await renderDashboard([APPROVED]);
        openMenu();
        expect(menuItem('dispatch.actions.cancel')).toBeInTheDocument();

        fireEvent.click(menuItem('dispatch.actions.cancel')!);
        expect(mocks.cancelDispatchOrder).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'common.yes' }));
        await waitFor(() => expect(mocks.cancelDispatchOrder).toHaveBeenCalledWith('o1'));
    });

    it('supervisor ve Cancelar en En Preparacion', async () => {
        setProfile('supervisor');
        await renderDashboard([IN_PREP]);
        openMenu();
        expect(menuItem('dispatch.actions.cancel')).toBeInTheDocument();
    });

    it('multi-rol: despachador con supervisor en roles tambien ve Cancelar', async () => {
        setProfile('despachador', ['despachador', 'supervisor']);
        await renderDashboard([APPROVED]);
        openMenu();
        expect(menuItem('dispatch.actions.cancel')).toBeInTheDocument();
    });

    it('despachador puro NO ve Cancelar aunque el pedido este Aprobado', async () => {
        setProfile('despachador');
        await renderDashboard([APPROVED]);
        openMenu();
        // Prueba que el pedido SI se renderizo con sus acciones de workflow, y que Cancelar no.
        expect(menuItem('dispatch.actions.startPreparation')).toBeInTheDocument();
        expect(menuItem('dispatch.actions.cancel')).not.toBeInTheDocument();
    });

    it('admin NO ve Cancelar en un pedido Entregado', async () => {
        await renderDashboard([DELIVERED]);
        openMenu();
        expect(menuItem('dispatch.actions.cancel')).not.toBeInTheDocument();
    });
});

describe('Despacho (caracterizacion) - realtime', () => {
    it('suscribe el canal dispatch-updates filtrando status=eq.Cancelled', async () => {
        await renderDashboard([APPROVED]);
        expect(mocks.channelFn).toHaveBeenCalledWith('dispatch-updates');
        expect(mocks.channel.on).toHaveBeenCalledWith(
            'postgres_changes',
            expect.objectContaining({ event: 'UPDATE', table: 'orders', filter: 'status=eq.Cancelled' }),
            expect.any(Function)
        );
        expect(mocks.channel.subscribe).toHaveBeenCalled();
    });

    it('una cancelacion remota muestra toast con el folio y vuelve a consultar la lista', async () => {
        await renderDashboard([APPROVED]);
        const callsBefore = mocks.getDispatchColumns.mock.calls.length;

        mocks.handlers.current?.({ new: { order_number: 'PED-009', tenant_id: 't1' } });

        await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
        const [message, type] = mocks.toast.mock.calls[0] as [string, string];
        expect(message).toContain('PED-009');
        expect(type).toBe('warning');
        await waitFor(() => expect(mocks.getDispatchColumns.mock.calls.length).toBeGreaterThan(callsBefore));
    });

    it('removeChannel al desmontar', async () => {
        loadOrders([APPROVED]);
        const { unmount } = render(
            <MemoryRouter>
                <DispatcherDashboard />
            </MemoryRouter>
        );
        await waitFor(() => expect(mocks.channelFn).toHaveBeenCalled());
        expect(mocks.removeChannel).not.toHaveBeenCalled();
        unmount();
        expect(mocks.removeChannel).toHaveBeenCalledWith(mocks.channel);
    });
});

describe('Despacho (caracterizacion) - busqueda y fechas llegan al servicio', () => {
    it('carga inicial: tenant del perfil, sin busqueda ni fechas', async () => {
        await renderDashboard([APPROVED]);
        expect(lastListCall()).toEqual({ tenantId: 't1', search: '', dateFrom: undefined, dateTo: undefined });
    });

    it('escribir en el buscador consulta con ese termino (debounce)', async () => {
        await renderDashboard([APPROVED]);
        fireEvent.change(screen.getByPlaceholderText('dispatch.filters.search'), { target: { value: 'Maria' } });
        await waitFor(() => expect(lastListCall().search).toBe('Maria'));
    });

    it('rango de fechas desde/hasta llega como dateFrom/dateTo', async () => {
        await renderDashboard([APPROVED]);
        // Los campos de fecha son enmascarados (DDMMAAAA) y emiten ISO en la URL.
        fireEvent.change(screen.getByLabelText('dispatch.filters.from'), { target: { value: '01122026' } });
        fireEvent.change(screen.getByLabelText('dispatch.filters.to'), { target: { value: '15122026' } });

        await waitFor(() =>
            expect(lastListCall()).toMatchObject({ dateFrom: '2026-12-01', dateTo: '2026-12-15' })
        );
    });
});

describe('Despacho (caracterizacion) - PDF', () => {
    it('la accion Ver PDF llama handleViewOrder con el pedido', async () => {
        await renderDashboard([APPROVED]);
        openMenu();
        fireEvent.click(menuItem('dispatch.actions.viewPdf')!);
        expect(mocks.viewOrder).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1', order_number: 'PED-001' }));
    });

    it('el menu de la tarjeta lista Ver detalle ademas de Ver PDF', async () => {
        await renderDashboard([APPROVED]);
        const items = openMenu();
        expect(within(items[0].parentElement as HTMLElement).getByRole('menuitem', { name: 'dispatch.actions.viewDetail' })).toBeInTheDocument();
    });
});
