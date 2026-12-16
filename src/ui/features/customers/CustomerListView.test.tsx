import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ getCustomers: vi.fn(), getCustomerCounts: vi.fn() }));

vi.mock('../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/customerService')>()),
    customerService: { getCustomers: mocks.getCustomers, getCustomerCounts: mocks.getCustomerCounts },
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../hooks/usePermissions',() => ({ usePermissions: () => ({ canAssignSeller: false }) }));
vi.mock('./hooks/useCustomerManagement', () => ({
    useCustomerManagement: () => ({
        formData: {}, isModalOpen: false, isSubmitting: false, error: null,
        updateField: vi.fn(), openCreateModal: vi.fn(), openEditModal: vi.fn(), closeModal: vi.fn(),
        handleSaveCustomer: vi.fn(), handleAssignSeller: vi.fn(), sellers: [], isAssigningSeller: null,
    }),
}));

import { CustomerListView } from './CustomerListView';
import { useCustomerStore } from '../../../store/customerStore';

const CUSTOMER = (id: string, name: string, source: 'whatsapp' | null) => ({
    id, tenant_id: 't1', assigned_seller_id: null, business_name: name, contact_name: name, phone: '50377772397',
    status: 'activo', price_type: 'cliente', created_at: '2026-12-02T10:00:00Z', deleted_at: null, source,
});

const renderList = () => render(<MemoryRouter><CustomerListView /></MemoryRouter>);

beforeEach(() => {
    vi.clearAllMocks();
    useCustomerStore.setState(useCustomerStore.getInitialState(), true);
    mocks.getCustomerCounts.mockResolvedValue({ all: 2, mayoreo: 0, cliente: 2, empleado: 0, inactive: 0, unassigned: 0, eligible: 1 });
    mocks.getCustomers.mockImplementation(async (_p: number, _q: string, filters?: { hideGuests?: boolean }) => {
        const all = [CUSTOMER('c1', 'Tienda Real', null), CUSTOMER('g1', 'Ana Invitada', 'whatsapp')];
        const data = filters?.hideGuests ? all.filter((c) => c.source === null) : all;
        return { data, total: data.length };
    });
});

describe('CustomerListView - invitados de WhatsApp (E4.3)', () => {
    it('por defecto: toggle "Ocultar invitados" activo y la consulta pide hideGuests:true', async () => {
        renderList();
        expect(await screen.findAllByText('Tienda Real')).not.toHaveLength(0);
        expect(screen.getByRole('checkbox', { name: 'Ocultar invitados' })).toBeChecked();
        expect(mocks.getCustomers).toHaveBeenCalledWith(1, '', expect.objectContaining({ hideGuests: true }), expect.any(Number));
        expect(screen.queryByText('Ana Invitada')).not.toBeInTheDocument();
        expect(screen.queryByText('Invitado (WhatsApp)')).not.toBeInTheDocument();
    });

    it('al apagar el toggle se vuelve a consultar con hideGuests:false y el invitado sale con su badge', async () => {
        renderList();
        await screen.findAllByText('Tienda Real');
        await userEvent.click(screen.getByRole('checkbox', { name: 'Ocultar invitados' }));
        await waitFor(() =>
            expect(mocks.getCustomers).toHaveBeenCalledWith(1, '', expect.objectContaining({ hideGuests: false }), expect.any(Number)),
        );
        expect((await screen.findAllByText('Ana Invitada')).length).toBeGreaterThan(0);
        expect(screen.getAllByText('Invitado (WhatsApp)').length).toBeGreaterThan(0);
        expect(screen.getByRole('checkbox', { name: 'Ocultar invitados' })).not.toBeChecked();
    });

    it('el badge solo aparece en invitados: el cliente normal no lo lleva', async () => {
        renderList();
        await screen.findAllByText('Tienda Real');
        await userEvent.click(screen.getByRole('checkbox', { name: 'Ocultar invitados' }));
        await screen.findAllByText('Ana Invitada');
        // DOM unico (R4b): un solo badge, solo para el invitado
        expect(screen.getAllByText('Invitado (WhatsApp)')).toHaveLength(1);
    });

    it('el toggle se vuelve a encender y oculta de nuevo', async () => {
        renderList();
        await screen.findAllByText('Tienda Real');
        const toggle = screen.getByRole('checkbox', { name: 'Ocultar invitados' });
        await userEvent.click(toggle);
        await screen.findAllByText('Ana Invitada');
        await userEvent.click(toggle);
        await waitFor(() => expect(screen.queryByText('Ana Invitada')).not.toBeInTheDocument());
    });
});
