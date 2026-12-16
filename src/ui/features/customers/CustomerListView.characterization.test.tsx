import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

/**
 * Caracterizacion (R4b, batch 1): fija el comportamiento ACTUAL de la lista de Clientes (busqueda,
 * Pedido, control de vinculo por rol, paginacion desktop vs load-more mobile) ANTES del rediseño.
 * Despues del rediseño solo se adaptan los disparadores (menu en vez de iconos); las aserciones se mantienen.
 * El hook real `useCustomerManagement` y los stores reales; solo se mockean servicios y permisos.
 */
const mocks = vi.hoisted(() => ({
    getCustomers: vi.fn(),
    getCustomerCounts: vi.fn(),
    desktop: { value: false },
    updateCustomer: vi.fn(),
    updateCustomerSeller: vi.fn(),
    getTenantEmployees: vi.fn(),
    perms: { canAssignSeller: false, isAdmin: false, isSupervisor: false } as Record<string, boolean>,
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
vi.mock('../../../hooks/useMediaQuery', () => ({ useMediaQuery: () => mocks.desktop.value }));
vi.mock('../../../services/tenantService', () => ({ tenantService: { getTenantEmployees: mocks.getTenantEmployees } }));
vi.mock('../../../hooks/usePermissions', () => ({ usePermissions: () => mocks.perms }));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

import { CustomerListView } from './CustomerListView';
import { useCustomerStore } from '../../../store/customerStore';
import { useOrderStore } from '../../../store/orderStore';
import { useAuthStore } from '../../../store/authStore';

const CUSTOMER = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    id, tenant_id: 't1', assigned_seller_id: null, business_name: name, contact_name: 'Contacto', phone: '50377772397',
    status: 'activo', price_type: 'cliente', created_at: '2026-12-02T10:00:00Z', deleted_at: null, source: null,
    auth_user_id: null, linked_at: null, ...extra,
});

const Probe = () => <span data-testid="path">{useLocation().pathname}</span>;
const renderList = () => render(<MemoryRouter initialEntries={['/clientes']}><CustomerListView /><Probe /></MemoryRouter>);

beforeEach(() => {
    vi.clearAllMocks();
    mocks.perms = { canAssignSeller: false, isAdmin: false, isSupervisor: false };
    useCustomerStore.setState(useCustomerStore.getInitialState(), true);
    useOrderStore.setState({ selectedCustomer: null } as never);
    useAuthStore.setState({ profile: { tenant_id: 't1', role: 'admin' } as never });
    mocks.getTenantEmployees.mockResolvedValue([]);
    Element.prototype.scrollIntoView = vi.fn();
    mocks.desktop.value = false;
    mocks.getCustomerCounts.mockResolvedValue({ all: 1, mayoreo: 0, cliente: 1, empleado: 0, inactive: 0, unassigned: 1, eligible: 1 });
    mocks.getCustomers.mockResolvedValue({ data: [CUSTOMER('c1', 'Tienda Ana')], total: 1 });
});

// R4b: las acciones de fila viven en un menu (DOM unico). Abre el menu de la fila y elige un item.
const openMenu = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Acciones de ${name}` }));
const pickItem = (label: string) => fireEvent.click(screen.getByRole('menuitem', { name: label }));
const hasItem = (label: string) => screen.queryByRole('menuitem', { name: label }) !== null;

describe('CustomerListView - busqueda (caracterizacion)', () => {
    it('escribir en el buscador consulta la pagina 1 con el termino tras el debounce', async () => {
        renderList();
        await screen.findAllByText('Tienda Ana');
        fireEvent.change(screen.getByPlaceholderText(/buscar por nombre/i), { target: { value: 'ceiba' } });
        await waitFor(() =>
            expect(mocks.getCustomers).toHaveBeenCalledWith(1, 'ceiba', expect.objectContaining({ hideGuests: true }), expect.any(Number)),
        );
    });

    it('un segundo termino distinto vuelve a consultar con ese termino (no queda el anterior)', async () => {
        renderList();
        await screen.findAllByText('Tienda Ana');
        const input = screen.getByPlaceholderText(/buscar por nombre/i);
        fireEvent.change(input, { target: { value: 'ceiba' } });
        await waitFor(() => expect(mocks.getCustomers).toHaveBeenCalledWith(1, 'ceiba', expect.anything(), expect.any(Number)));
        fireEvent.change(input, { target: { value: 'palma' } });
        await waitFor(() => expect(mocks.getCustomers).toHaveBeenCalledWith(1, 'palma', expect.anything(), expect.any(Number)));
    });
});

describe('CustomerListView - Pedido (caracterizacion)', () => {
    it('"Pedido" fija el cliente en el orderStore y navega a /catalogo', async () => {
        renderList();
        await screen.findAllByText('Tienda Ana');
        openMenu('Tienda Ana');
        pickItem('Hacer pedido');
        expect(useOrderStore.getState().selectedCustomer?.id).toBe('c1');
        expect(useOrderStore.getState().selectedCustomer?.business_name).toBe('Tienda Ana');
        expect(screen.getByTestId('path')).toHaveTextContent('/catalogo');
    });

    it('con varios clientes, "Pedido" de la 2da fila fija ese cliente y no el primero', async () => {
        mocks.getCustomers.mockResolvedValue({ data: [CUSTOMER('c1', 'Tienda Ana'), CUSTOMER('c2', 'Tienda Beto')], total: 2 });
        renderList();
        await screen.findAllByText('Tienda Beto');
        openMenu('Tienda Beto');
        pickItem('Hacer pedido');
        expect(useOrderStore.getState().selectedCustomer?.id).toBe('c2');
    });
});

describe('CustomerListView - vinculo por rol (caracterizacion)', () => {
    it('admin ve la accion "Vincular cuenta"', async () => {
        mocks.perms = { canAssignSeller: true, isAdmin: true, isSupervisor: false };
        renderList();
        await screen.findAllByText('Tienda Ana');
        openMenu('Tienda Ana');
        expect(hasItem('Vincular usuario')).toBe(true);
    });

    it('supervisor ve la accion "Vincular cuenta"', async () => {
        mocks.perms = { canAssignSeller: true, isAdmin: false, isSupervisor: true };
        renderList();
        await screen.findAllByText('Tienda Ana');
        openMenu('Tienda Ana');
        expect(hasItem('Vincular usuario')).toBe(true);
    });

    it('vendedor (sin admin/supervisor) NO ve la accion de vinculo', async () => {
        renderList();
        await screen.findAllByText('Tienda Ana');
        openMenu('Tienda Ana');
        expect(hasItem('Editar')).toBe(true);
        expect(hasItem('Vincular usuario')).toBe(false);
        expect(hasItem('Desvincular usuario')).toBe(false);
    });

    it('admin con cliente ya vinculado ve "Desvincular" y no "Vincular cuenta"', async () => {
        mocks.perms = { canAssignSeller: true, isAdmin: true, isSupervisor: false };
        mocks.getCustomers.mockResolvedValue({
            data: [CUSTOMER('c1', 'Tienda Ana', { auth_user_id: 'u1', linked_at: '2026-12-01T00:00:00Z' })], total: 1,
        });
        renderList();
        await screen.findAllByText('Tienda Ana');
        openMenu('Tienda Ana');
        expect(hasItem('Desvincular usuario')).toBe(true);
        expect(hasItem('Vincular usuario')).toBe(false);
    });
});

describe('CustomerListView - paginacion (caracterizacion)', () => {
    const page1 = Array.from({ length: 20 }, (_, i) => CUSTOMER(`p1-${i}`, `Cliente Uno ${i}`));
    const page2 = Array.from({ length: 5 }, (_, i) => CUSTOMER(`p2-${i}`, `Cliente Dos ${i}`));
    beforeEach(() => {
        mocks.getCustomers.mockImplementation(async (page: number) =>
            page === 1 ? { data: page1, total: 25 } : { data: page2, total: 25 });
    });

    it('desktop: ir a la pagina 2 REEMPLAZA los registros (fetchPage)', async () => {
        mocks.desktop.value = true;
        renderList();
        await screen.findAllByText('Cliente Uno 0');
        fireEvent.click(screen.getByRole('button', { name: '2' }));
        await waitFor(() => expect(mocks.getCustomers).toHaveBeenCalledWith(2, '', expect.anything(), expect.any(Number)));
        await waitFor(() => expect(useCustomerStore.getState().customers).toHaveLength(5));
        expect(useCustomerStore.getState().customers[0].id).toBe('p2-0');
        expect(useCustomerStore.getState().page).toBe(2);
    });

    it('mobile: "Cargar mas clientes" ACUMULA la pagina 2 (fetchCustomers)', async () => {
        renderList();
        await screen.findAllByText('Cliente Uno 0');
        fireEvent.click(screen.getByRole('button', { name: /cargar más clientes/i }));
        await waitFor(() => expect(mocks.getCustomers).toHaveBeenCalledWith(2, '', expect.anything(), expect.any(Number)));
        await waitFor(() => expect(useCustomerStore.getState().customers).toHaveLength(25));
        expect(useCustomerStore.getState().customers[20].id).toBe('p2-0');
    });
});
