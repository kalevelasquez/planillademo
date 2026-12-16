import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/**
 * Caracterizacion (R5a, batch 1): fija el comportamiento ACTUAL del modal crear/editar de la lista de
 * Clientes con el hook REAL `useCustomerManagement`, para poder extraerlo a `CustomerFormModal` sin
 * cambiar nada. Solo se mockean servicios, permisos y toast.
 */
const mocks = vi.hoisted(() => ({
    getCustomers: vi.fn(),
    getCustomerCounts: vi.fn(),
    createCustomer: vi.fn(),
    updateCustomer: vi.fn(),
    updateCustomerSeller: vi.fn(),
    getTenantEmployees: vi.fn(),
    showToast: vi.fn(),
    perms: { canAssignSeller: false, isAdmin: false, isSupervisor: false } as Record<string, boolean>,
}));

vi.mock('../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/customerService')>()),
    customerService: {
        getCustomers: mocks.getCustomers,
        getCustomerCounts: mocks.getCustomerCounts,
        createCustomer: mocks.createCustomer,
        updateCustomer: mocks.updateCustomer,
        updateCustomerSeller: mocks.updateCustomerSeller,
    },
}));
vi.mock('../../../services/tenantService', () => ({ tenantService: { getTenantEmployees: mocks.getTenantEmployees } }));
vi.mock('../../../hooks/usePermissions', () => ({ usePermissions: () => mocks.perms }));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));

import { CustomerListView } from './CustomerListView';
import { useCustomerStore } from '../../../store/customerStore';
import { useAuthStore } from '../../../store/authStore';

const CUSTOMER = {
    id: 'c1', tenant_id: 't1', assigned_seller_id: 's1', business_name: 'Tienda Ana', contact_name: 'Ana Perez',
    phone: '50377772397', email: 'ana@x.com', address: 'Calle 1 #2', department: 'San Salvador',
    municipality: 'Soyapango', identification_number: 'NIT-123', internal_code: 'INT-9',
    notes: 'Entregar por la tarde', status: 'inactivo', price_type: 'mayoreo', created_at: '2026-12-02T10:00:00Z',
    deleted_at: null, source: null, auth_user_id: null, linked_at: null,
};

const renderList = () => render(<MemoryRouter><CustomerListView /></MemoryRouter>);

const openEdit = async () => {
    renderList();
    // R4b: la edicion vive en el menu de acciones de la fila (DOM unico, tarjetas en jsdom)
    fireEvent.click(await screen.findByRole('button', { name: 'Acciones de Tienda Ana' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Editar' }));
    return screen.findByRole('heading', { name: 'Actualizar Cliente' });
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.perms = { canAssignSeller: false, isAdmin: false, isSupervisor: false };
    useCustomerStore.setState(useCustomerStore.getInitialState(), true);
    useAuthStore.setState({ profile: { tenant_id: 't1', role: 'admin' } as never });
    mocks.getCustomers.mockResolvedValue({ data: [CUSTOMER], total: 1 });
    mocks.getCustomerCounts.mockResolvedValue({ all: 1, mayoreo: 1, cliente: 0, empleado: 0, inactive: 1, unassigned: 0, eligible: 0 });
    mocks.getTenantEmployees.mockResolvedValue([
        { id: 's1', full_name: 'Vera Vendedora', role: 'vendedor' },
        { id: 's2', full_name: 'Victor Vendedor', role: 'vendedor' },
    ]);
});

describe('CustomerListView modal - crear (caracterizacion)', () => {
    it('"Nuevo Cliente" abre el modal de registro con todos los campos vacios y estado activo', async () => {
        renderList();
        fireEvent.click(await screen.findByRole('button', { name: /nuevo cliente/i }));
        expect(await screen.findByRole('heading', { name: 'Nuevo Cliente' })).toBeInTheDocument();
        expect((screen.getByLabelText(/nombre o raz/i) as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText(/correo electr/i) as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText(/c.digo interno/i) as HTMLInputElement).value).toBe('');
        expect(screen.getByRole('button', { name: 'Registrar Cliente' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Guardar Cambios' })).toBeNull();
    });

    it('enviar llama a createCustomer con tenant, estado/lista por defecto y agrega el cliente a la lista', async () => {
        const created = { ...CUSTOMER, id: 'c9', business_name: 'Tienda Nueva' };
        mocks.createCustomer.mockResolvedValue(created);
        renderList();
        fireEvent.click(await screen.findByRole('button', { name: /nuevo cliente/i }));
        fireEvent.change(await screen.findByLabelText(/nombre o raz/i), { target: { value: 'Tienda Nueva' } });
        fireEvent.click(screen.getByRole('button', { name: 'Registrar Cliente' }));

        await waitFor(() => expect(mocks.createCustomer).toHaveBeenCalledTimes(1));
        expect(mocks.createCustomer).toHaveBeenCalledWith(expect.objectContaining({
            tenant_id: 't1', business_name: 'Tienda Nueva', status: 'activo', price_type: 'cliente',
            email: null, assigned_seller_id: null,
        }));
        expect(mocks.updateCustomer).not.toHaveBeenCalled();
        expect(mocks.showToast).toHaveBeenCalledWith('Cliente creado correctamente.', 'success');
        await waitFor(() => expect(screen.queryByRole('heading', { name: 'Nuevo Cliente' })).toBeNull());
        expect(useCustomerStore.getState().customers.map((c) => c.id)).toContain('c9');
    });
});

describe('CustomerListView modal - editar (caracterizacion)', () => {
    it('precarga todos los campos del cliente, incluidos email y notas', async () => {
        await openEdit();
        expect((screen.getByLabelText(/nombre o raz/i) as HTMLInputElement).value).toBe('Tienda Ana');
        expect((screen.getByLabelText(/c.digo interno/i) as HTMLInputElement).value).toBe('INT-9');
        expect((screen.getByLabelText(/identificaci.n fiscal/i) as HTMLInputElement).value).toBe('NIT-123');
        expect((screen.getByLabelText(/nombre del contacto/i) as HTMLInputElement).value).toBe('Ana Perez');
        expect((screen.getByLabelText(/correo electr/i) as HTMLInputElement).value).toBe('ana@x.com');
        expect((screen.getByLabelText(/departamento/i) as HTMLInputElement).value).toBe('San Salvador');
        expect((screen.getByLabelText(/municipio/i) as HTMLInputElement).value).toBe('Soyapango');
        expect(screen.getByDisplayValue('Calle 1 #2')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Entregar por la tarde')).toBeInTheDocument();
        expect(screen.getByDisplayValue('7777-2397')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Mayoreo')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Guardar Cambios' })).toBeInTheDocument();
    });

    it('enviar llama a updateCustomer con los valores editados y refleja el cambio en la lista', async () => {
        mocks.updateCustomer.mockResolvedValue({ ...CUSTOMER, contact_name: 'Ana Maria' });
        await openEdit();
        fireEvent.change(screen.getByLabelText(/nombre del contacto/i), { target: { value: 'Ana Maria' } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar Cambios' }));

        await waitFor(() => expect(mocks.updateCustomer).toHaveBeenCalledTimes(1));
        expect(mocks.updateCustomer).toHaveBeenCalledWith('c1', expect.objectContaining({
            tenant_id: 't1', business_name: 'Tienda Ana', contact_name: 'Ana Maria', email: 'ana@x.com',
            notes: 'Entregar por la tarde', status: 'inactivo', price_type: 'mayoreo', assigned_seller_id: 's1',
        }));
        expect(mocks.createCustomer).not.toHaveBeenCalled();
        expect(mocks.showToast).toHaveBeenCalledWith('Cliente actualizado correctamente.', 'success');
        await waitFor(() => expect(screen.queryByRole('heading', { name: 'Actualizar Cliente' })).toBeNull());
        expect(useCustomerStore.getState().customers.find((c) => c.id === 'c1')?.contact_name).toBe('Ana Maria');
    });

    it('el error del servicio se muestra en el modal y el modal sigue abierto', async () => {
        mocks.updateCustomer.mockRejectedValue(new Error('No se pudo guardar el cliente'));
        await openEdit();
        fireEvent.click(screen.getByRole('button', { name: 'Guardar Cambios' }));
        expect(await screen.findByText('No se pudo guardar el cliente')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Actualizar Cliente' })).toBeInTheDocument();
    });

    it('cliente vinculado: el modal muestra el indicador "Vinculado" (R5a); uno sin vinculo no', async () => {
        mocks.getCustomers.mockResolvedValue({ data: [{ ...CUSTOMER, auth_user_id: 'u1', linked_at: '2026-12-01T00:00:00Z' }], total: 1 });
        await openEdit();
        // el badge de la fila ya dice "Vinculado" (DOM unico); el modal agrega uno mas
        expect(screen.getAllByText('Vinculado')).toHaveLength(2);
    });

    it('cliente sin vinculo: ningun "Vinculado" en la pantalla', async () => {
        await openEdit();
        expect(screen.queryByText('Vinculado')).toBeNull();
    });

    it('cerrar con Cancelar oculta el modal sin llamar al servicio', async () => {
        await openEdit();
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('heading', { name: 'Actualizar Cliente' })).toBeNull());
        expect(mocks.updateCustomer).not.toHaveBeenCalled();
    });
});

describe('CustomerListView modal - selector de vendedor (caracterizacion)', () => {
    it('sin canAssignSeller el modal no ofrece selector de vendedor', async () => {
        await openEdit();
        expect(screen.queryByText('Vendedor Responsable')).toBeNull();
        expect(screen.queryByRole('option', { name: 'Sin vendedor asignado' })).toBeNull();
    });

    it('con canAssignSeller el modal ofrece el selector con los vendedores y guarda el elegido', async () => {
        mocks.perms = { canAssignSeller: true, isAdmin: true, isSupervisor: false };
        mocks.updateCustomer.mockResolvedValue({ ...CUSTOMER, assigned_seller_id: 's2' });
        await openEdit();
        const label = await screen.findByText('Vendedor Responsable');
        const select = label.parentElement!.querySelector('select') as HTMLSelectElement;
        await waitFor(() => expect(within(select).getByRole('option', { name: 'Victor Vendedor' })).toBeInTheDocument());
        expect(within(select).getByRole('option', { name: 'Sin vendedor asignado' })).toBeInTheDocument();
        expect(select.value).toBe('s1');

        fireEvent.change(select, { target: { value: 's2' } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar Cambios' }));
        await waitFor(() => expect(mocks.updateCustomer).toHaveBeenCalledWith('c1', expect.objectContaining({ assigned_seller_id: 's2' })));
    });
});
