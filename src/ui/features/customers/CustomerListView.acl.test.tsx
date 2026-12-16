import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { i18nMock } from '../dispatch/dispatchTestUtils';

/**
 * R4b batch 5: contenedor rediseñado del listado de Clientes (spec admin-customers-list ACL-01..11).
 * Servicios, permisos, media query y toast mockeados; stores y hooks de la feature REALES.
 */
vi.mock('react-i18next', () => i18nMock());

const mocks = vi.hoisted(() => ({
    getCustomers: vi.fn(),
    getCustomerCounts: vi.fn(),
    updateCustomer: vi.fn(),
    updateCustomerSeller: vi.fn(),
    getTenantEmployees: vi.fn(),
    showToast: vi.fn(),
    perms: { canAssignSeller: true, isAdmin: true, isSupervisor: false } as Record<string, boolean>,
    desktop: { value: true },
}));

vi.mock('../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/customerService')>()),
    customerService: {
        getCustomers: mocks.getCustomers,
        getCustomerCounts: mocks.getCustomerCounts,
        updateCustomer: mocks.updateCustomer,
        updateCustomerSeller: mocks.updateCustomerSeller,
    },
}));
vi.mock('../../../services/tenantService', () => ({ tenantService: { getTenantEmployees: mocks.getTenantEmployees } }));
vi.mock('../../../hooks/usePermissions', () => ({ usePermissions: () => mocks.perms }));
vi.mock('../../../hooks/useMediaQuery', () => ({ useMediaQuery: () => mocks.desktop.value }));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));

import { CustomerListView } from './CustomerListView';
import { useCustomerStore } from '../../../store/customerStore';
import { useOrderStore } from '../../../store/orderStore';
import { useAuthStore } from '../../../store/authStore';

const C = (id: string, name: string, over: Record<string, unknown> = {}) => ({
    id, tenant_id: 't1', assigned_seller_id: null, business_name: name, contact_name: 'Contacto', phone: '50377772397',
    status: 'activo', price_type: 'cliente', created_at: '2026-12-02T10:00:00Z', deleted_at: null, source: null,
    auth_user_id: null, linked_at: null, ...over,
});
const ALL = [
    C('c1', 'Tienda Ana', { price_type: 'mayoreo', assigned_seller_id: 's1', seller: { full_name: 'Vera Vendedora' }, municipality: 'Soyapango' }),
    C('c2', 'Tienda Beto'),
    C('c3', 'Tienda Caro', { price_type: 'empleado' }),
    C('g1', 'Invitada Gina', { source: 'whatsapp' }),
    C('i1', 'Tienda Inactiva', { status: 'inactivo' }),
];
const COUNTS = { all: 11, mayoreo: 5, cliente: 5, empleado: 1, inactive: 2, unassigned: 3, eligible: 9 };

type F = { hideGuests?: boolean; price_type?: string; status?: string; unassigned?: boolean };
/** Emula al servidor: aplica los filtros sobre el catalogo de prueba. */
const serve = async (_p: number, q: string, f: F = {}) => {
    const data = ALL.filter((c) =>
        (!f.hideGuests || c.source === null) && (!f.price_type || c.price_type === f.price_type) &&
        (!f.status || c.status === f.status) && (!f.unassigned || c.assigned_seller_id === null) &&
        (!q || c.business_name.toLowerCase().includes(q.toLowerCase())));
    return { data, total: data.length };
};

const Probe = () => <span data-testid="path">{useLocation().pathname}</span>;
const renderList = () => render(<MemoryRouter initialEntries={['/clientes']}><CustomerListView /><Probe /></MemoryRouter>);

const menuBtn = (name: string) => screen.getByRole('button', { name: `customers.list.row.menuLabel|name=${name}` });
const pick = (key: string) => fireEvent.click(screen.getByRole('menuitem', { name: `customers.list.menu.${key}` }));
const chip = (key: string) => screen.getByRole('button', { name: new RegExp(`customers\\.list\\.chips\\.${key}`) });
const lastFilters = () => mocks.getCustomers.mock.calls[mocks.getCustomers.mock.calls.length - 1][2] as F;
const waitRows = () => screen.findByRole('link', { name: 'Tienda Ana' });

beforeEach(() => {
    vi.clearAllMocks();
    mocks.perms = { canAssignSeller: true, isAdmin: true, isSupervisor: false };
    mocks.desktop.value = true;
    useCustomerStore.setState(useCustomerStore.getInitialState(), true);
    useOrderStore.setState({ selectedCustomer: null } as never);
    useAuthStore.setState({ profile: { tenant_id: 't1', role: 'admin' } as never });
    Element.prototype.scrollIntoView = vi.fn();
    mocks.getCustomers.mockImplementation(serve);
    mocks.getCustomerCounts.mockResolvedValue(COUNTS);
    mocks.updateCustomer.mockResolvedValue({});
    mocks.updateCustomerSeller.mockResolvedValue(undefined);
    mocks.getTenantEmployees.mockResolvedValue([{ id: 's1', full_name: 'Vera Vendedora', role: 'vendedor' }, { id: 's2', full_name: 'Victor Vendedor', role: 'vendedor' }]);
});

describe('CustomerListView - encabezado y filtros (ACL-01..03)', () => {
    it('muestra eyebrow, titulo, descripcion y "Nuevo cliente"; el panel de filtros ya no existe', async () => {
        renderList();
        await waitRows();
        expect(screen.getByText('customers.list.eyebrow')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'customers.list.title' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /customers\.list\.newCustomer/ })).toBeInTheDocument();
        expect(screen.queryByText('customers.filters_label')).toBeNull();
        expect(screen.queryByText('customers.filter_department')).toBeNull();
    });

    it('chips con conteos globales; "—" mientras cargan', async () => {
        let resolve!: (v: unknown) => void;
        mocks.getCustomerCounts.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
        renderList();
        await waitRows();
        const chipsGroup = () => within(screen.getByRole('group', { name: 'customers.list.chips.ariaLabel' }));
        expect(chipsGroup().getAllByText('—')).toHaveLength(5);
        resolve(COUNTS);
        await waitFor(() => expect(chip('all')).toHaveTextContent('11'));
        expect(chip('mayoreo')).toHaveTextContent('5');
        expect(chip('inactivos')).toHaveTextContent('2');
    });

    it('error de conteos: "—" en los chips pero la lista sigue funcionando', async () => {
        mocks.getCustomerCounts.mockRejectedValue(new Error('boom'));
        renderList();
        await waitRows();
        const group = within(screen.getByRole('group', { name: 'customers.list.chips.ariaLabel' }));
        await waitFor(() => expect(group.getAllByText('—')).toHaveLength(5));
        expect(screen.getByRole('link', { name: 'Tienda Beto' })).toBeInTheDocument();
    });

    it('chip Mayoreo consulta pagina 1 con price_type y deja solo esa lista; Todos restaura', async () => {
        renderList();
        await waitRows();
        fireEvent.click(chip('mayoreo'));
        await waitFor(() => expect(lastFilters()).toMatchObject({ price_type: 'mayoreo', hideGuests: true }));
        expect(mocks.getCustomers.mock.calls.at(-1)![0]).toBe(1);
        await waitFor(() => expect(screen.queryByRole('link', { name: 'Tienda Beto' })).toBeNull());
        expect(screen.getByRole('link', { name: 'Tienda Ana' })).toBeInTheDocument();
        fireEvent.click(chip('all'));
        await screen.findByRole('link', { name: 'Tienda Beto' });
    });

    it('chip Inactivos filtra status=inactivo y la fila inactiva sale atenuada con su badge', async () => {
        renderList();
        await waitRows();
        fireEvent.click(chip('inactivos'));
        await waitFor(() => expect(lastFilters()).toMatchObject({ status: 'inactivo' }));
        const link = await screen.findByRole('link', { name: 'Tienda Inactiva' });
        expect(link.closest('tr')).toHaveAttribute('data-inactive', 'true');
        expect(screen.getByText('customers.list.row.inactive')).toBeInTheDocument();
    });

    it('los conteos NO se piden de nuevo al buscar o cambiar de chip, solo con el toggle de invitados', async () => {
        renderList();
        await waitRows();
        await waitFor(() => expect(mocks.getCustomerCounts).toHaveBeenCalledTimes(1));
        fireEvent.change(screen.getByPlaceholderText('customers.list.searchPlaceholder'), { target: { value: 'ceiba' } });
        await waitFor(() => expect(mocks.getCustomers).toHaveBeenCalledWith(1, 'ceiba', expect.anything(), expect.any(Number)));
        fireEvent.click(chip('cliente'));
        await waitFor(() => expect(lastFilters()).toMatchObject({ price_type: 'cliente' }));
        expect(mocks.getCustomerCounts).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('checkbox', { name: 'customers.hideGuests' }));
        await waitFor(() => expect(mocks.getCustomerCounts).toHaveBeenLastCalledWith({ hideGuests: false }));
    });

    it('buscar + chip se combinan', async () => {
        renderList();
        await waitRows();
        fireEvent.change(screen.getByPlaceholderText('customers.list.searchPlaceholder'), { target: { value: 'tienda' } });
        fireEvent.click(chip('empleado'));
        await waitFor(() => expect(mocks.getCustomers).toHaveBeenCalledWith(1, 'tienda', expect.objectContaining({ price_type: 'empleado' }), expect.any(Number)));
    });
});

describe('CustomerListView - fila y menu (ACL-04, ACL-07, ACL-08)', () => {
    it('el nombre enlaza al perfil del cliente', async () => {
        renderList();
        expect(await waitRows()).toHaveAttribute('href', '/clientes/c1');
    });

    it('Hacer pedido fija el cliente y abre /catalogo', async () => {
        renderList();
        await waitRows();
        fireEvent.click(menuBtn('Tienda Beto'));
        pick('order');
        expect(useOrderStore.getState().selectedCustomer?.id).toBe('c2');
        expect(screen.getByTestId('path')).toHaveTextContent('/catalogo');
    });

    it('Historial de pedidos navega al perfil /clientes/:id', async () => {
        renderList();
        await waitRows();
        fireEvent.click(menuBtn('Tienda Ana'));
        pick('history');
        expect(screen.getByTestId('path')).toHaveTextContent('/clientes/c1');
    });

    it('Desactivar confirma y envia updateCustomer(id,{status:inactivo}); luego refresca la lista y los conteos', async () => {
        renderList();
        await waitRows();
        const countsBefore = mocks.getCustomerCounts.mock.calls.length;
        const callsBefore = mocks.getCustomers.mock.calls.length;
        fireEvent.click(menuBtn('Tienda Beto'));
        pick('deactivate');
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.confirmDeactivate' }));
        await waitFor(() => expect(mocks.updateCustomer).toHaveBeenCalledWith('c2', { status: 'inactivo' }));
        await waitFor(() => expect(mocks.getCustomerCounts.mock.calls.length).toBeGreaterThan(countsBefore));
        await waitFor(() => expect(mocks.getCustomers.mock.calls.length).toBeGreaterThan(callsBefore));
    });

    it('Desactivar cancelado no envia nada', async () => {
        renderList();
        await waitRows();
        fireEvent.click(menuBtn('Tienda Beto'));
        pick('deactivate');
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.cancel' }));
        expect(mocks.updateCustomer).not.toHaveBeenCalled();
    });

    it('cliente inactivo: el menu ofrece Reactivar y envia status activo', async () => {
        renderList();
        await waitRows();
        fireEvent.click(menuBtn('Tienda Inactiva'));
        expect(screen.queryByRole('menuitem', { name: 'customers.list.menu.deactivate' })).toBeNull();
        pick('reactivate');
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.confirmReactivate' }));
        await waitFor(() => expect(mocks.updateCustomer).toHaveBeenCalledWith('i1', { status: 'activo' }));
    });

    it('Asignar vendedor (individual) abre el modal, asigna y refresca la lista', async () => {
        renderList();
        await waitRows();
        fireEvent.click(menuBtn('Tienda Beto'));
        pick('assign');
        const dialog = await screen.findByRole('dialog');
        await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Victor Vendedor' })).toBeInTheDocument());
        fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 's2' } });
        const before = mocks.getCustomers.mock.calls.length;
        fireEvent.click(within(dialog).getByRole('button', { name: 'customerProfile.assign.confirm' }));
        await waitFor(() => expect(mocks.updateCustomerSeller).toHaveBeenCalledWith('c2', 's2'));
        await waitFor(() => expect(mocks.getCustomers.mock.calls.length).toBeGreaterThan(before));
    });

    it('rol vendedor: sin Asignar ni Vincular en el menu, sin checkboxes ni banner', async () => {
        mocks.perms = { canAssignSeller: false, isAdmin: false, isSupervisor: false };
        renderList();
        await waitRows();
        await waitFor(() => expect(chip('all')).toHaveTextContent('11'));
        fireEvent.click(menuBtn('Tienda Beto'));
        expect(screen.queryByRole('menuitem', { name: 'customers.list.menu.assign' })).toBeNull();
        expect(screen.queryByRole('menuitem', { name: 'customers.list.menu.link' })).toBeNull();
        expect(screen.getByRole('menuitem', { name: 'customers.list.menu.edit' })).toBeInTheDocument();
        expect(screen.queryAllByRole('checkbox', { name: /row\.select/ })).toHaveLength(0);
        expect(screen.queryByText(/customers\.list\.banner/)).toBeNull();
    });
});

describe('CustomerListView - banner sin vendedor (ACL-09)', () => {
    it('muestra "N clientes sin vendedor"; "Asignar en grupo" filtra solo sin vendedor activos; "Ver todos" restaura', async () => {
        renderList();
        await waitRows();
        expect(await screen.findByText('customers.list.banner.some|count=3')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'customers.list.banner.assignGroup' }));
        await waitFor(() => expect(lastFilters()).toMatchObject({ unassigned: true, status: 'activo', hideGuests: true }));
        await waitFor(() => expect(screen.queryByRole('link', { name: 'Tienda Ana' })).toBeNull());
        expect(screen.getByRole('link', { name: 'Tienda Beto' })).toBeInTheDocument();
        expect(screen.getByText('customers.list.banner.showing')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'customers.list.banner.viewAll' }));
        await screen.findByRole('link', { name: 'Tienda Ana' });
        expect(lastFilters().unassigned).toBeFalsy();
    });

    it('todos los elegibles sin vendedor: copy "Ningun cliente tiene vendedor"', async () => {
        mocks.getCustomerCounts.mockResolvedValue({ ...COUNTS, unassigned: 9, eligible: 9 });
        renderList();
        expect(await screen.findByText('customers.list.banner.all')).toBeInTheDocument();
    });

    it('sin clientes sin vendedor no hay banner', async () => {
        mocks.getCustomerCounts.mockResolvedValue({ ...COUNTS, unassigned: 0 });
        renderList();
        await waitRows();
        await waitFor(() => expect(chip('all')).toHaveTextContent('11'));
        expect(screen.queryByText(/customers\.list\.banner/)).toBeNull();
    });
});

describe('CustomerListView - asignacion en grupo (ACL-10)', () => {
    const selectRow = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name: `customers.list.row.select|name=${name}` }));

    it('invitados visibles: checkbox deshabilitado y "seleccionar todos" no los marca', async () => {
        renderList();
        await waitRows();
        fireEvent.click(screen.getByRole('checkbox', { name: 'customers.hideGuests' })); // los muestra
        await screen.findByRole('link', { name: 'Invitada Gina' });
        const guest = screen.getByRole('checkbox', { name: 'customers.list.row.select|name=Invitada Gina' }) as HTMLInputElement;
        expect(guest).toBeDisabled();
        fireEvent.click(screen.getByRole('checkbox', { name: 'customers.list.selectAll' }));
        expect(guest.checked).toBe(false);
        expect((screen.getByRole('checkbox', { name: 'customers.list.row.select|name=Tienda Ana' }) as HTMLInputElement).checked).toBe(true);
    });

    it('fallo parcial: 3 seleccionados, el 2do falla -> resumen "2 asignados, 1 fallo" con su nombre; refresca y limpia la seleccion', async () => {
        mocks.updateCustomerSeller.mockImplementation(async (id: string) => { if (id === 'c2') throw new Error('rls'); });
        renderList();
        await waitRows();
        selectRow('Tienda Ana'); selectRow('Tienda Beto'); selectRow('Tienda Caro');
        expect(screen.getByTestId('bulk-action-bar')).toHaveTextContent('customers.list.bulk.selected|count=3');
        fireEvent.click(screen.getByRole('button', { name: 'customers.list.bulk.assignSeller' }));
        const dialog = await screen.findByRole('dialog');
        await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Victor Vendedor' })).toBeInTheDocument());
        fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 's2' } });
        const countsBefore = mocks.getCustomerCounts.mock.calls.length;
        const listBefore = mocks.getCustomers.mock.calls.length;
        fireEvent.click(within(dialog).getByRole('button', { name: 'customers.list.bulk.confirm' }));
        await within(dialog).findByText('customers.list.bulk.summaryOneFailed|ok=2');
        expect(within(dialog).getByText('Tienda Beto')).toBeInTheDocument();
        fireEvent.click(within(dialog).getByRole('button', { name: 'customers.list.bulk.close' }));
        await waitFor(() => expect(mocks.getCustomers.mock.calls.length).toBeGreaterThan(listBefore));
        await waitFor(() => expect(mocks.getCustomerCounts.mock.calls.length).toBeGreaterThan(countsBefore));
        await waitFor(() => expect(screen.queryByTestId('bulk-action-bar')).toBeNull());
    });

    it('cambiar de chip limpia la seleccion', async () => {
        renderList();
        await waitRows();
        selectRow('Tienda Ana');
        expect(screen.getByTestId('bulk-action-bar')).toBeInTheDocument();
        fireEvent.click(chip('cliente'));
        await waitFor(() => expect(screen.queryByTestId('bulk-action-bar')).toBeNull());
    });

    it('buscar limpia la seleccion', async () => {
        renderList();
        await waitRows();
        selectRow('Tienda Ana');
        expect(screen.getByTestId('bulk-action-bar')).toBeInTheDocument();
        fireEvent.change(screen.getByPlaceholderText('customers.list.searchPlaceholder'), { target: { value: 'ana' } });
        await waitFor(() => expect(screen.queryByTestId('bulk-action-bar')).toBeNull());
    });

    it('alternar "Ocultar invitados" limpia la seleccion', async () => {
        renderList();
        await waitRows();
        selectRow('Tienda Ana');
        expect(screen.getByTestId('bulk-action-bar')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('checkbox', { name: 'customers.hideGuests' }));
        await waitFor(() => expect(screen.queryByTestId('bulk-action-bar')).toBeNull());
    });
});

describe('CustomerListView - responsive (ACL-11)', () => {
    it('desktop: tabla y nunca tarjetas a la vez', async () => {
        renderList();
        await waitRows();
        expect(screen.getByRole('table')).toBeInTheDocument();
        expect(screen.getAllByRole('link', { name: 'Tienda Ana' })).toHaveLength(1);
        expect(screen.queryByRole('button', { name: /cargar|load_more/i })).toBeNull();
    });

    it('movil (<1024px): tarjetas sin tabla, menu como sheet y "Cargar mas"', async () => {
        mocks.desktop.value = false;
        mocks.getCustomers.mockImplementation(async () => ({ data: ALL.slice(0, 3), total: 45 }));
        renderList();
        await waitRows();
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.getAllByRole('link', { name: 'Tienda Ana' })).toHaveLength(1);
        fireEvent.click(menuBtn('Tienda Ana'));
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
        fireEvent.click(screen.getByTestId('row-actions-backdrop'));
        expect(screen.getByRole('button', { name: 'customers.load_more' })).toBeInTheDocument();
    });
});
