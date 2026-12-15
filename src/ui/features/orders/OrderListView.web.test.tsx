import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
    getOrders: vi.fn(),
    countTabCounts: vi.fn(),
    approve: vi.fn(),
    assign: vi.fn(),
    getUsers: vi.fn(),
    navRefresh: vi.fn(),
    toast: vi.fn(),
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as any,
    access: { canApprove: true, canDispatch: true, isLoading: false },
}));

vi.mock('../../../services/orderService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: {
        getOrders: mocks.getOrders,
        getAllOrders: vi.fn(),
        countTabCounts: mocks.countTabCounts,
        approveWebOrder: mocks.approve,
        assignSeller: mocks.assign,
        rejectWebOrder: vi.fn(),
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

import { OrderListView } from './OrderListView';
import { WebOrderError } from '../../../services/orderService';
import { makeOrder, makeItem } from './list/orderListFixtures';

const COUNTS = { 'por-aprobar': 2, borrador: 0, aprobado: 1, 'en-preparacion': 1, entregado: 0, cancelado: 0, todos: 4 };

const Where: React.FC = () => {
    const loc = useLocation();
    return <div data-testid="where">{loc.pathname}{loc.search}</div>;
};

const setAccess = (role: string, canApprove: boolean, roles: string[] = [role]) => {
    mocks.profile = { id: 'u1', tenant_id: 't1', role, roles };
    mocks.access = { canApprove, canDispatch: true, isLoading: false };
};

const renderView = async (orders: unknown[], url = '/pedidos', waitFor1 = 'PED-001') => {
    mocks.getOrders.mockResolvedValue({ data: orders, count: orders.length });
    render(
        <MemoryRouter initialEntries={[url]}>
            <Routes>
                <Route path="/pedidos" element={<><OrderListView /><Where /></>} />
                <Route path="/despacho" element={<><div>PANTALLA DESPACHO</div><Where /></>} />
            </Routes>
        </MemoryRouter>
    );
    await waitFor(() => expect(screen.getAllByText(waitFor1).length).toBeGreaterThan(0));
};

const openMenu = async (index = 0) => {
    await userEvent.click(screen.getAllByRole('button', { name: 'Acciones del pedido' })[index]);
    return screen.getByRole('menu');
};

const LEGACY = makeOrder({ id: 'l1', order_number: 'PED-LEG', origin: 'interno', channel: null });

beforeEach(() => {
    vi.clearAllMocks();
    setAccess('admin', true);
    mocks.countTabCounts.mockResolvedValue(COUNTS);
    mocks.getUsers.mockResolvedValue({ data: [] });
});

describe('OrderListView - tabs y URL', () => {
    it('muestra los 7 tabs con conteos globales', async () => {
        await renderView([makeOrder()]);
        expect(await screen.findByRole('tab', { name: /Todos/ })).toBeInTheDocument();
        await waitFor(() => expect(screen.getByRole('tab', { name: /Por aprobar/ })).toHaveTextContent('2'));
        expect(screen.getAllByRole('tab')).toHaveLength(7);
    });

    it('cambiar de tab actualiza la URL y consulta ese estado (desc)', async () => {
        await renderView([makeOrder()]);
        await userEvent.click(screen.getByRole('tab', { name: /Aprobado/ }));
        await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/pedidos?tab=aprobado'));
        await waitFor(() =>
            expect(mocks.getOrders).toHaveBeenLastCalledWith(
                't1', 1, '', expect.objectContaining({ status: 'Approved', ascending: false, withItems: false }), 25
            )
        );
    });

    it('el parametro customer_id (historial del cliente) llega a la consulta', async () => {
        await renderView([makeOrder()], '/pedidos?tab=todos&customer_id=c9');
        expect(mocks.getOrders).toHaveBeenCalledWith(
            't1', 1, '', expect.objectContaining({ customerId: 'c9', status: undefined }), 25
        );
    });

    it('sin can_approve abre en Todos, sin checkboxes ni Aprobar', async () => {
        setAccess('vendedor', false);
        await renderView([makeOrder()]);
        expect(mocks.getOrders).toHaveBeenCalledWith('t1', 1, '', expect.objectContaining({ status: undefined }), 25);
        expect(screen.getByRole('tab', { name: /Todos/ })).toHaveAttribute('aria-selected', 'true');
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
        await openMenu();
        expect(screen.queryByRole('menuitem', { name: 'Aprobar' })).not.toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Rechazar' })).not.toBeInTheDocument();
    });
});

describe('OrderListView - Por aprobar: canal y acciones', () => {
    it('chip Web en pedidos web; el interno no lo muestra', async () => {
        await renderView([makeOrder(), LEGACY]);
        const webRow = screen.getAllByText('PED-001')[0].closest('tr') as HTMLElement;
        const legacyRow = screen.getAllByText('PED-LEG')[0].closest('tr') as HTMLElement;
        expect(within(webRow).getByText('Web')).toBeInTheDocument();
        expect(within(legacyRow).queryByText('Web')).not.toBeInTheDocument();
    });

    it('web Pending: Aprobar, Asignar vendedor, Ver detalle, Escribir por WhatsApp y Rechazar al final; sin Duplicar/Eliminar/Cancelar', async () => {
        await renderView([makeOrder()]);
        const menu = await openMenu();
        const labels = within(menu).getAllByRole('menuitem').map(i => i.textContent);
        expect(labels).toEqual(['Aprobar', 'Asignar vendedor', 'Ver detalle', 'Escribir por WhatsApp', 'Rechazar']);
        for (const bad of ['Duplicar', 'Eliminar', 'Cancelar']) {
            expect(within(menu).queryByRole('menuitem', { name: bad })).not.toBeInTheDocument();
        }
    });

    it('interno Pending (legacy): Aprobar deshabilitado con el motivo', async () => {
        await renderView([LEGACY], '/pedidos', 'PED-LEG');
        const menu = await openMenu();
        const approve = within(menu).getByRole('menuitem', { name: /Aprobar/ });
        expect(approve).toHaveAttribute('aria-disabled', 'true');
        expect(menu).toHaveTextContent('Pedido interno pendiente (anterior al flujo web)');
    });

    it('el chip WhatsApp aparece para channel whatsapp', async () => {
        await renderView([makeOrder({ channel: 'whatsapp' })]);
        expect(screen.getAllByText('WhatsApp').length).toBeGreaterThan(0);
    });
});

describe('OrderListView - expansion solo donde hay datos', () => {
    it('Por aprobar: la fila se expande y muestra los productos', async () => {
        await renderView([makeOrder()]);
        await userEvent.click(screen.getAllByRole('button', { name: 'Ver productos del pedido PED-001' })[0]);
        expect((await screen.findAllByText('Mango p1')).length).toBeGreaterThan(0);
    });

    it('Por aprobar: expandir la fila B colapsa la fila A (una sola expandida)', async () => {
        const rowA = makeOrder({ id: 'oA', order_number: 'PED-A', order_items: [makeItem('iA', 'pA', 2, 10, { name: 'Producto Alfa' })] });
        const rowB = makeOrder({ id: 'oB', order_number: 'PED-B', order_items: [makeItem('iB', 'pB', 2, 10, { name: 'Producto Beta' })] });
        await renderView([rowA, rowB], '/pedidos', 'PED-A');
        // tabla desktop y tarjetas movil conviven en el DOM: se acota a la tabla
        const table = within(screen.getByRole('table'));

        await userEvent.click(table.getByRole('button', { name: 'Ver productos del pedido PED-A' }));
        expect(await table.findByText('Producto Alfa')).toBeInTheDocument();
        expect(table.queryByText('Producto Beta')).not.toBeInTheDocument();

        await userEvent.click(table.getByRole('button', { name: 'Ver productos del pedido PED-B' }));
        expect(await table.findByText('Producto Beta')).toBeInTheDocument();
        expect(table.queryByText('Producto Alfa')).not.toBeInTheDocument();
        expect(table.getByRole('button', { name: 'Ver productos del pedido PED-A' })).toHaveAttribute('aria-expanded', 'false');
        expect(table.getAllByRole('button', { expanded: true })).toHaveLength(1);
    });

    it('Todos: no hay control de expandir (los items no se cargan)', async () => {
        await renderView([makeOrder({ status: 'Approved', order_items: undefined })], '/pedidos?tab=todos');
        expect(screen.queryByRole('button', { name: /Ver productos del pedido/ })).not.toBeInTheDocument();
    });
});

describe('OrderListView - acciones por estado', () => {
    it('supervisor multi-rol ve Cancelar en un pedido Aprobado; vendedor no', async () => {
        setAccess('vendedor', false, ['vendedor', 'supervisor']);
        await renderView([makeOrder({ status: 'Approved', origin: 'interno' })], '/pedidos?tab=aprobado');
        const menu = await openMenu();
        expect(within(menu).getByRole('menuitem', { name: 'Cancelar' })).toBeInTheDocument();
    });

    it('vendedor sin rol de cancelar no ve Cancelar', async () => {
        setAccess('vendedor', false);
        await renderView([makeOrder({ status: 'Approved', origin: 'interno' })], '/pedidos?tab=aprobado');
        const menu = await openMenu();
        expect(within(menu).queryByRole('menuitem', { name: /Cancelar/ })).not.toBeInTheDocument();
    });

    it('"Ver en Despacho" abre el panel del pedido: /despacho?pedido=<id>', async () => {
        await renderView([makeOrder({ id: 'ord-77', status: 'In Preparation', origin: 'interno' })], '/pedidos?tab=en-preparacion');
        await openMenu();
        await userEvent.click(screen.getByRole('menuitem', { name: 'Ver en Despacho' }));
        expect(await screen.findByText('PANTALLA DESPACHO')).toBeInTheDocument();
        expect(screen.getByTestId('where')).toHaveTextContent('/despacho?pedido=ord-77');
    });
});

describe('OrderListView - aprobacion masiva', () => {
    const TWO = [
        makeOrder({ id: 'o1', order_number: 'PED-001', created_at: '2026-01-01T09:00:00Z' }),
        makeOrder({ id: 'o2', order_number: 'PED-002', created_at: '2026-01-01T10:00:00Z' }),
    ];

    it('seleccionar muestra la barra y deja espacio inferior (pb-40) para no tapar la ultima fila', async () => {
        await renderView(TWO);
        expect(screen.getByTestId('orders-list-root').className).not.toContain('pb-40');
        await userEvent.click(screen.getAllByRole('checkbox', { name: 'Seleccionar pedido PED-001' })[0]);
        expect(await screen.findByTestId('bulk-action-bar')).toHaveTextContent('1 pedido seleccionado');
        expect(screen.getByTestId('bulk-action-bar').className).toContain('fixed');
        expect(screen.getByTestId('bulk-action-bar').className).toContain('bottom-16');
        expect(screen.getByTestId('orders-list-root').className).toContain('pb-40');
    });

    it('2 pedidos, el segundo falla: resumen "1 aprobados, 1 fallidos" y refresca lista, conteos y badges', async () => {
        mocks.approve
            .mockResolvedValueOnce('PED-001')
            .mockRejectedValueOnce(new WebOrderError('insufficient_stock', 'orders.web.insufficientStock', 'Pera lote L1: pedido 9, disponible 2'));
        await renderView(TWO);
        await userEvent.click(screen.getAllByRole('checkbox', { name: 'Seleccionar todos los pedidos' })[0]);
        expect(await screen.findByTestId('bulk-action-bar')).toHaveTextContent('2 pedidos seleccionados');
        const listCalls = mocks.getOrders.mock.calls.length;
        await userEvent.click(screen.getByRole('button', { name: 'Aprobar seleccionados' }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('1 aprobados, 1 fallidos');
        expect(dialog).toHaveTextContent('Pera lote L1: pedido 9, disponible 2');
        expect(mocks.approve).toHaveBeenNthCalledWith(1, 'o1');
        expect(mocks.approve).toHaveBeenNthCalledWith(2, 'o2');
        await waitFor(() => expect(mocks.getOrders.mock.calls.length).toBeGreaterThan(listCalls));
        expect(mocks.navRefresh).toHaveBeenCalled();
    });

    it('R2b: seleccion mixta (web Pending + Approved) solo aprueba el web Pending', async () => {
        mocks.approve.mockResolvedValue('PED-001');
        const approvedOrder = makeOrder({ id: 'a1', order_number: 'PED-APR', status: 'Approved' });
        await renderView([...TWO, approvedOrder], '/pedidos?tab=todos');
        await userEvent.click(screen.getAllByRole('checkbox', { name: 'Seleccionar pedido PED-001' })[0]);
        await userEvent.click(screen.getAllByRole('checkbox', { name: 'Seleccionar pedido PED-APR' })[0]);
        expect(await screen.findByTestId('bulk-action-bar')).toHaveTextContent('2 pedidos seleccionados');
        await userEvent.click(screen.getByRole('button', { name: 'Aprobar seleccionados' }));
        await screen.findByRole('dialog');
        expect(mocks.approve).toHaveBeenCalledTimes(1);
        expect(mocks.approve).toHaveBeenCalledWith('o1');
    });

    it('R2b: con solo pedidos Approved seleccionados la barra aparece y Aprobar seleccionados queda deshabilitado', async () => {
        const approvedOrder = makeOrder({ id: 'a1', order_number: 'PED-APR', status: 'Approved' });
        await renderView([approvedOrder], '/pedidos?tab=aprobado', 'PED-APR');
        await userEvent.click(screen.getAllByRole('checkbox', { name: 'Seleccionar pedido PED-APR' })[0]);
        expect(await screen.findByTestId('bulk-action-bar')).toHaveTextContent('1 pedido seleccionado');
        const approveBtn = screen.getByRole('button', { name: 'Aprobar seleccionados' });
        expect(approveBtn).toBeDisabled();
        await userEvent.click(approveBtn);
        expect(mocks.approve).not.toHaveBeenCalled();
    });
});

describe('OrderListView - asignar vendedor (R2b)', () => {
    const TWO = [
        makeOrder({ id: 'o1', order_number: 'PED-001', created_at: '2026-01-01T09:00:00Z' }),
        makeOrder({ id: 'o2', order_number: 'PED-002', created_at: '2026-01-01T10:00:00Z' }),
    ];
    const USERS = [
        { id: 's1', full_name: 'Ana Vendedora', is_active: true, role: ['vendedor'] },
        { id: 'd1', full_name: 'Diego Despachador', is_active: true, role: ['despachador'] },
    ];
    const item = (id: string, ok: boolean, code: string | null = null) => ({ id, ok, code, orderNumber: id === 'o1' ? 'PED-001' : 'PED-002' });

    beforeEach(() => { mocks.getUsers.mockResolvedValue({ data: USERS }); });

    const pickSeller = async (dialog: HTMLElement) => {
        await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Ana Vendedora' })).toBeInTheDocument());
        await userEvent.selectOptions(within(dialog).getByLabelText('Vendedor'), 's1');
    };

    it('la accion de fila abre el modal para ese pedido y asigna solo vendedores asignables', async () => {
        mocks.assign.mockResolvedValue([item('o1', true)]);
        await renderView(TWO);
        await openMenu(0);
        await userEvent.click(screen.getByRole('menuitem', { name: 'Asignar vendedor' }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('Pedido PED-001');
        await pickSeller(dialog);
        expect(within(dialog).queryByRole('option', { name: 'Diego Despachador' })).not.toBeInTheDocument();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Asignar' }));
        await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith(['o1'], 's1'));
    });

    it('barra masiva: "Asignar vendedor" aplica a toda la seleccion; resultado parcial, refresca lista/conteos/badges y limpia seleccion', async () => {
        mocks.assign.mockResolvedValue([item('o1', true), item('o2', false, 'WA001')]);
        await renderView(TWO);
        await userEvent.click(screen.getAllByRole('checkbox', { name: 'Seleccionar todos los pedidos' })[0]);
        const bar = await screen.findByTestId('bulk-action-bar');
        expect(bar).toHaveTextContent('2 pedidos seleccionados');
        const listCalls = mocks.getOrders.mock.calls.length;
        await userEvent.click(within(bar).getByRole('button', { name: 'Asignar vendedor' }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('2 pedidos seleccionados');
        await pickSeller(dialog);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Asignar' }));
        await waitFor(() => expect(dialog).toHaveTextContent('1 asignados, 1 fallidos'));
        expect(mocks.assign).toHaveBeenCalledWith(['o1', 'o2'], 's1');
        expect(dialog).toHaveTextContent('PED-002');
        await waitFor(() => expect(mocks.getOrders.mock.calls.length).toBeGreaterThan(listCalls));
        expect(mocks.navRefresh).toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByTestId('bulk-action-bar')).not.toBeInTheDocument());
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('sin can_approve no hay barra masiva ni accion "Asignar vendedor"', async () => {
        setAccess('vendedor', false);
        await renderView([makeOrder()]);
        expect(screen.queryByTestId('bulk-action-bar')).not.toBeInTheDocument();
        await openMenu();
        expect(screen.queryByRole('menuitem', { name: 'Asignar vendedor' })).not.toBeInTheDocument();
    });
});

describe('OrderListView - movil', () => {
    it('tabs con scroll horizontal; tarjetas para movil con menu como bottom sheet', async () => {
        await renderView([makeOrder()]);
        expect(screen.getByRole('tablist').className).toContain('overflow-x-auto');
        const triggers = screen.getAllByRole('button', { name: 'Acciones del pedido' });
        await userEvent.click(triggers[triggers.length - 1]); // la ultima es la de la tarjeta movil
        expect(screen.getByRole('menu').getAttribute('data-presentation')).toBe('sheet');
    });
});
