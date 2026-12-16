import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CustomerFormModal } from './CustomerFormModal';
import type { CustomerFormData } from '../hooks/useCustomerManagement';

const FORM: CustomerFormData = {
    id: 'c1', businessName: 'Tienda Ana', contactName: 'Ana', phone: '7777-2397', email: 'ana@x.com', address: '',
    department: '', municipality: '', identificationNumber: '', internalCode: '', notes: '', status: 'activo',
    price_type: 'cliente', assigned_seller_id: '',
};

const baseProps = () => ({
    isOpen: true, formData: FORM, isSubmitting: false, error: null as string | null,
    updateField: vi.fn(), closeModal: vi.fn(), handleSaveCustomer: vi.fn((e: React.SyntheticEvent) => { e.preventDefault(); return Promise.resolve(); }),
    sellers: [{ id: 's1', full_name: 'Vera Vendedora', role: 'vendedor' }] as never, canAssignSeller: false,
});

describe('CustomerFormModal - indicador de cuenta vinculada (ACP-03)', () => {
    it('ficha vinculada: muestra "Vinculado" de solo lectura junto al titulo', () => {
        render(<CustomerFormModal {...baseProps()} linkedAt="2026-12-01T00:00:00Z" />);
        expect(screen.getByText('Vinculado')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Actualizar Cliente' })).toBeInTheDocument();
    });

    it('ficha sin vinculo: no muestra el indicador', () => {
        render(<CustomerFormModal {...baseProps()} linkedAt={null} />);
        expect(screen.getByRole('heading', { name: 'Actualizar Cliente' })).toBeInTheDocument();
        expect(screen.queryByText('Vinculado')).toBeNull();
    });

    it('sin la prop linkedAt (crear cliente) tampoco lo muestra', () => {
        render(<CustomerFormModal {...baseProps()} formData={{ ...FORM, id: undefined }} />);
        expect(screen.getByRole('heading', { name: 'Nuevo Cliente' })).toBeInTheDocument();
        expect(screen.queryByText('Vinculado')).toBeNull();
    });
});

describe('CustomerFormModal - contrato de props', () => {
    it('cerrado no renderiza nada', () => {
        const { container } = render(<CustomerFormModal {...baseProps()} isOpen={false} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('escribir en un campo llama updateField; enviar llama handleSaveCustomer; Cancelar llama closeModal', () => {
        const props = baseProps();
        render(<CustomerFormModal {...props} />);
        fireEvent.change(screen.getByLabelText(/correo electr/i), { target: { value: 'bob@x.com' } });
        expect(props.updateField).toHaveBeenCalledWith('email', 'bob@x.com');
        fireEvent.click(screen.getByRole('button', { name: 'Guardar Cambios' }));
        expect(props.handleSaveCustomer).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(props.closeModal).toHaveBeenCalledTimes(1);
    });

    it('muestra el error recibido y el selector de vendedor solo con canAssignSeller', () => {
        const { rerender } = render(<CustomerFormModal {...baseProps()} error="Fallo al guardar" />);
        expect(screen.getByText('Fallo al guardar')).toBeInTheDocument();
        expect(screen.queryByText('Vendedor Responsable')).toBeNull();
        rerender(<CustomerFormModal {...baseProps()} canAssignSeller />);
        expect(screen.getByText('Vendedor Responsable')).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'Vera Vendedora' })).toBeInTheDocument();
    });
});
