import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Customer } from '../../../../services/customerService';

vi.mock('react-i18next', () => i18nMock());

const perms = { isAdmin: true, isSupervisor: false, canAssignSeller: true };
vi.mock('../../../../hooks/usePermissions', () => ({ usePermissions: () => perms }));
let isDesktop = true;
vi.mock('../../../../hooks/useMediaQuery', () => ({ useMediaQuery: () => isDesktop }));

const openEditModal = vi.fn();
const handleAssignSeller = vi.fn();
vi.mock('../hooks/useCustomerManagement', () => ({
    useCustomerManagement: (opts: { onCustomerChanged?: () => void }) => {
        (globalThis as unknown as { __opts: unknown }).__opts = opts;
        return {
            formData: {}, isModalOpen: false, isSubmitting: false, error: null, updateField: vi.fn(),
            openEditModal, closeModal: vi.fn(), handleSaveCustomer: vi.fn(), handleAssignSeller,
            sellers: [{ id: 's2', full_name: 'Beto', role: 'vendedor' }], isAssigningSeller: null,
        };
    },
}));

const startLink = vi.fn();
const startUnlink = vi.fn();
let isLinked = false;
vi.mock('../components/useCustomerLinkFlow', () => ({
    useCustomerLinkFlow: () => ({ isLinked, startLink, startUnlink, modals: null }),
}));

const updateCustomerSvc = vi.fn();
vi.mock('../../../../services/customerService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/customerService')>()),
    customerService: { updateCustomer: (...a: unknown[]) => updateCustomerSvc(...a) },
}));
const storeUpdate = vi.fn();
vi.mock('../../../../store/customerStore', () => ({ useCustomerStore: () => ({ updateCustomer: storeUpdate }) }));
const showToast = vi.fn();
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast }) }));

import { ProfileActionsMenu } from './ProfileActionsMenu';

const customer = {
    id: 'c1', tenant_id: 't', business_name: 'Tienda', status: 'activo', price_type: 'cliente',
    assigned_seller_id: 's1', created_at: '2026-01-01T00:00:00Z', deleted_at: null, source: null, auth_user_id: null, linked_at: null,
} as unknown as Customer;

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'customerProfile.menu.trigger' }));
const item = (name: string) => screen.queryByRole('menuitem', { name });

describe('ProfileActionsMenu', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        Object.assign(perms, { isAdmin: true, isSupervisor: false, canAssignSeller: true });
        isLinked = false;
        isDesktop = true;
        updateCustomerSvc.mockResolvedValue({});
        handleAssignSeller.mockResolvedValue(true);
    });

    it('en escritorio el menú es popover y en móvil (<lg) es bottom sheet', () => {
        const { unmount } = render(<ProfileActionsMenu customer={customer} onChanged={vi.fn()} />);
        openMenu();
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'popover');
        unmount();
        isDesktop = false;
        render(<ProfileActionsMenu customer={customer} onChanged={vi.fn()} />);
        openMenu();
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
        expect(screen.getByTestId('row-actions-backdrop')).toBeInTheDocument();
    });

    it('si asignar vendedor falla el modal sigue abierto y muestra el error; si funciona se cierra', async () => {
        handleAssignSeller.mockResolvedValueOnce(false);
        render(<ProfileActionsMenu customer={customer} onChanged={vi.fn()} />);
        openMenu();
        fireEvent.click(item('customerProfile.menu.assignSeller')!);
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 's2' } });
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.assign.confirm' }));
        await waitFor(() => expect(screen.getByText('customerProfile.assign.error')).toBeInTheDocument());
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.assign.confirm' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('admin ve Editar, Asignar vendedor, Vincular y Desactivar', () => {
        render(<ProfileActionsMenu customer={customer} onChanged={vi.fn()} />);
        openMenu();
        expect(item('customerProfile.menu.edit')).toBeInTheDocument();
        expect(item('customerProfile.menu.assignSeller')).toBeInTheDocument();
        expect(item('customers.link.action_link')).toBeInTheDocument();
        expect(item('customerProfile.menu.deactivate')).toBeInTheDocument();
    });

    it('vendedor (sin permisos de gestión) solo ve Editar y Desactivar', () => {
        Object.assign(perms, { isAdmin: false, isSupervisor: false, canAssignSeller: false });
        render(<ProfileActionsMenu customer={customer} onChanged={vi.fn()} />);
        openMenu();
        expect(item('customerProfile.menu.edit')).toBeInTheDocument();
        expect(item('customerProfile.menu.assignSeller')).not.toBeInTheDocument();
        expect(item('customers.link.action_link')).not.toBeInTheDocument();
    });

    it('cliente vinculado ofrece Desvincular y llama startUnlink', () => {
        isLinked = true;
        render(<ProfileActionsMenu customer={{ ...customer, auth_user_id: 'a1', linked_at: '2026-02-01T00:00:00Z' }} onChanged={vi.fn()} />);
        openMenu();
        fireEvent.click(item('customers.link.action_unlink')!);
        expect(startUnlink).toHaveBeenCalled();
    });

    it('Editar abre el formulario con el cliente', () => {
        render(<ProfileActionsMenu customer={customer} onChanged={vi.fn()} />);
        openMenu();
        fireEvent.click(item('customerProfile.menu.edit')!);
        expect(openEditModal).toHaveBeenCalledWith(customer);
    });

    it('guardar/asignar en la gestión recarga el perfil (onCustomerChanged = onChanged)', () => {
        const onChanged = vi.fn();
        render(<ProfileActionsMenu customer={customer} onChanged={onChanged} />);
        (globalThis as unknown as { __opts: { onCustomerChanged: () => void } }).__opts.onCustomerChanged();
        expect(onChanged).toHaveBeenCalled();
    });

    it('Asignar vendedor abre el modal y confirma con handleAssignSeller', () => {
        render(<ProfileActionsMenu customer={customer} onChanged={vi.fn()} />);
        openMenu();
        fireEvent.click(item('customerProfile.menu.assignSeller')!);
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 's2' } });
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.assign.confirm' }));
        expect(handleAssignSeller).toHaveBeenCalledWith('c1', 's2');
    });

    it('Desactivar pide confirmación y guarda status inactivo', async () => {
        const onChanged = vi.fn();
        render(<ProfileActionsMenu customer={customer} onChanged={onChanged} />);
        openMenu();
        fireEvent.click(item('customerProfile.menu.deactivate')!);
        expect(updateCustomerSvc).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.confirmDeactivate' }));
        await waitFor(() => expect(updateCustomerSvc).toHaveBeenCalledWith('c1', { status: 'inactivo' }));
        await waitFor(() => expect(storeUpdate).toHaveBeenCalledWith('c1', { status: 'inactivo' }));
        await waitFor(() => expect(onChanged).toHaveBeenCalled());
    });

    it('cliente inactivo ofrece Reactivar', async () => {
        render(<ProfileActionsMenu customer={{ ...customer, status: 'inactivo' }} onChanged={vi.fn()} />);
        openMenu();
        fireEvent.click(item('customerProfile.menu.reactivate')!);
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.confirmReactivate' }));
        await waitFor(() => expect(updateCustomerSvc).toHaveBeenCalledWith('c1', { status: 'activo' }));
    });

    it('si falla el cambio de estado muestra error y no recarga', async () => {
        updateCustomerSvc.mockRejectedValue(new Error('boom'));
        const onChanged = vi.fn();
        render(<ProfileActionsMenu customer={customer} onChanged={onChanged} />);
        openMenu();
        fireEvent.click(item('customerProfile.menu.deactivate')!);
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.confirmDeactivate' }));
        await waitFor(() => expect(showToast).toHaveBeenCalledWith('customerProfile.status.error', 'error'));
        expect(onChanged).not.toHaveBeenCalled();
    });
});
