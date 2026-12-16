import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ getCustomers: vi.fn(), getCustomerCounts: vi.fn(), updateField: vi.fn(), error: null as string | null }));

vi.mock('../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/customerService')>()),
    customerService: { getCustomers: mocks.getCustomers, getCustomerCounts: mocks.getCustomerCounts },
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../hooks/usePermissions',() => ({ usePermissions: () => ({ canAssignSeller: false }) }));
vi.mock('./hooks/useCustomerManagement', () => ({
    useCustomerManagement: () => ({
        formData: {
            businessName: 'Tienda', contactName: '', phone: '', address: '', department: '', municipality: '',
            identificationNumber: '', internalCode: '', notes: '', status: 'activo', price_type: 'cliente',
            assigned_seller_id: '', email: 'ana@x.com',
        },
        isModalOpen: true, isSubmitting: false, error: mocks.error,
        updateField: mocks.updateField, openCreateModal: vi.fn(), openEditModal: vi.fn(), closeModal: vi.fn(),
        handleSaveCustomer: vi.fn(), handleAssignSeller: vi.fn(), sellers: [], isAssigningSeller: null,
    }),
}));

import { CustomerListView } from './CustomerListView';
import { useCustomerStore } from '../../../store/customerStore';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.error = null;
    useCustomerStore.setState(useCustomerStore.getInitialState(), true);
    mocks.getCustomers.mockResolvedValue({ data: [], total: 0 });
    mocks.getCustomerCounts.mockResolvedValue({ all: 0, mayoreo: 0, cliente: 0, empleado: 0, inactive: 0, unassigned: 0, eligible: 0 });
});

describe('CustomerListView - campo Email del formulario (S3)', () => {
    it('muestra el campo Email precargado y type=email', async () => {
        render(<MemoryRouter><CustomerListView /></MemoryRouter>);
        const input = (await screen.findByLabelText(/correo electr/i)) as HTMLInputElement;
        expect(input.value).toBe('ana@x.com');
        expect(input.type).toBe('email');
    });

    it('al escribir actualiza el campo `email` del formulario', async () => {
        render(<MemoryRouter><CustomerListView /></MemoryRouter>);
        const input = await screen.findByLabelText(/correo electr/i);
        fireEvent.change(input, { target: { value: 'bob@x.com' } });
        expect(mocks.updateField).toHaveBeenCalledWith('email', 'bob@x.com');
    });

    it('el error de formato (mensaje i18n del hook) es visible en el modal', async () => {
        mocks.error = 'Ingresa un correo electrónico válido.';
        render(<MemoryRouter><CustomerListView /></MemoryRouter>);
        expect(await screen.findByText('Ingresa un correo electrónico válido.')).toBeInTheDocument();
    });
});
