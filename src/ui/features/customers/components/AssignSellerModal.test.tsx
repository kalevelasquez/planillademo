import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Customer } from '../../../../services/customerService';

vi.mock('react-i18next', () => i18nMock());

import { AssignSellerModal } from './AssignSellerModal';

const customer = { id: 'c1', business_name: 'Tienda', assigned_seller_id: 's1', seller: { full_name: 'Ana' } } as unknown as Customer;
const sellers = [
    { id: 's1', full_name: 'Ana', role: 'vendedor' },
    { id: 's2', full_name: 'Beto', role: 'vendedor' },
    { id: 's3', full_name: 'Carla', role: 'admin' },
] as never[];

describe('AssignSellerModal', () => {
    it('no renderiza si esta cerrado', () => {
        const { container } = render(<AssignSellerModal isOpen={false} customer={customer} sellers={sellers} isSaving={false} onClose={vi.fn()} onAssign={vi.fn()} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('lista solo vendedores (más el actual) y "Sin asignar", con el actual preseleccionado', () => {
        render(<AssignSellerModal isOpen customer={customer} sellers={sellers} isSaving={false} onClose={vi.fn()} onAssign={vi.fn()} />);
        const select = screen.getByRole('combobox') as HTMLSelectElement;
        expect(select.value).toBe('s1');
        expect(screen.getByRole('option', { name: 'Beto' })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: 'Carla' })).not.toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'customerProfile.assign.unassigned' })).toBeInTheDocument();
    });

    it('confirmar llama onAssign(customerId, sellerId) y cancelar cierra', () => {
        const onAssign = vi.fn();
        const onClose = vi.fn();
        render(<AssignSellerModal isOpen customer={customer} sellers={sellers} isSaving={false} onClose={onClose} onAssign={onAssign} />);
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 's2' } });
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.assign.confirm' }));
        expect(onAssign).toHaveBeenCalledWith('c1', 's2');
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.assign.cancel' }));
        expect(onClose).toHaveBeenCalled();
    });

    it('elegir "Sin asignar" envía "unassigned"', () => {
        const onAssign = vi.fn();
        render(<AssignSellerModal isOpen customer={customer} sellers={sellers} isSaving={false} onClose={vi.fn()} onAssign={onAssign} />);
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'unassigned' } });
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.assign.confirm' }));
        expect(onAssign).toHaveBeenCalledWith('c1', 'unassigned');
    });

    it('con error muestra el aviso dentro del modal', () => {
        render(<AssignSellerModal isOpen customer={customer} sellers={sellers} isSaving={false} hasError onClose={vi.fn()} onAssign={vi.fn()} />);
        expect(screen.getByRole('alert')).toHaveTextContent('customerProfile.assign.error');
    });

    it('sin error no hay aviso', () => {
        render(<AssignSellerModal isOpen customer={customer} sellers={sellers} isSaving={false} onClose={vi.fn()} onAssign={vi.fn()} />);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('con isSaving el botón confirmar queda deshabilitado', () => {
        render(<AssignSellerModal isOpen customer={customer} sellers={sellers} isSaving onClose={vi.fn()} onAssign={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'customerProfile.assign.confirm' })).toBeDisabled();
    });
});
