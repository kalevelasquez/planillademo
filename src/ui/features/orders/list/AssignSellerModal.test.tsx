import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { AssignSellerModal } from './AssignSellerModal';
import { orderService, WebOrderError } from '../../../../services/orderService';

const sellers = [{ id: 's1', name: 'Ana Vendedora' }, { id: 's2', name: 'Beto Supervisor' }];
const orders = [{ id: 'a', order_number: 'PED-A' }, { id: 'b', order_number: 'PED-B' }];
const item = (id: string, ok: boolean, code: string | null = null) => ({ id, ok, code, orderNumber: id === 'a' ? 'PED-A' : 'PED-B' });

const setup = (over: Partial<React.ComponentProps<typeof AssignSellerModal>> = {}) => {
    const props = { orders, sellers, onClose: vi.fn(), onFinished: vi.fn(), ...over };
    render(<AssignSellerModal {...props} />);
    return props;
};

describe('AssignSellerModal', () => {
    afterEach(() => vi.restoreAllMocks());

    it('renders nothing without orders', () => {
        setup({ orders: [] });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('is portaled to document.body with a 28rem width (never max-w-md)', () => {
        const { onClose } = setup();
        const dialog = screen.getByRole('dialog');
        expect(document.body.contains(dialog)).toBe(true);
        expect(dialog.className).toContain('max-w-[28rem]');
        expect(dialog.className).not.toContain('max-w-md');
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(onClose).toHaveBeenCalled();
    });

    it('lists only the given assignable sellers and keeps confirm disabled until one is chosen', () => {
        setup();
        const select = screen.getByLabelText('Vendedor') as HTMLSelectElement;
        expect(within(select).getAllByRole('option').map(o => o.textContent)).toEqual(['Seleccionar vendedor...', 'Ana Vendedora', 'Beto Supervisor']);
        expect(screen.getByRole('button', { name: 'Asignar' })).toBeDisabled();
        fireEvent.change(select, { target: { value: 's1' } });
        expect(screen.getByRole('button', { name: 'Asignar' })).toBeEnabled();
    });

    it('single order: shows the order number and submits [id] + seller', async () => {
        const assign = vi.spyOn(orderService, 'assignSeller').mockResolvedValue([item('a', true)]);
        setup({ orders: [orders[0]] });
        expect(screen.getByText(/PED-A/)).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Vendedor'), { target: { value: 's2' } });
        fireEvent.click(screen.getByRole('button', { name: 'Asignar' }));
        await waitFor(() => expect(assign).toHaveBeenCalledWith(['a'], 's2'));
    });

    it('bulk: partial result lists the failures with order number and reason, and calls onFinished', async () => {
        vi.spyOn(orderService, 'assignSeller').mockResolvedValue([item('a', true), item('b', false, 'WA001')]);
        const { onFinished } = setup();
        fireEvent.change(screen.getByLabelText('Vendedor'), { target: { value: 's1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Asignar' }));
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(within(dialog).getByText('1 asignados, 1 fallidos')).toBeInTheDocument());
        expect(within(dialog).getByText('PED-B')).toBeInTheDocument();
        // WA001 en asignacion: el motivo habla del estado, no de "ya fue aprobado o rechazado"
        expect(within(dialog).getByText(/no permite asignar vendedor/)).toBeInTheDocument();
        expect(within(dialog).queryByText(/ya fue aprobado/)).not.toBeInTheDocument();
        expect(onFinished).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    });

    it('disables the controls while running', async () => {
        let release!: () => void;
        vi.spyOn(orderService, 'assignSeller').mockImplementation(() => new Promise(res => { release = () => res([item('a', true)]); }));
        setup({ orders: [orders[0]] });
        fireEvent.change(screen.getByLabelText('Vendedor'), { target: { value: 's1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Asignar' }));
        await waitFor(() => expect(screen.getByLabelText('Vendedor')).toBeDisabled());
        expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
        release();
        await waitFor(() => expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument());
    });

    it('whole-call error (invalid seller) shows an alert and allows retry', async () => {
        vi.spyOn(orderService, 'assignSeller').mockRejectedValue(new WebOrderError('invalid_seller', 'orders.web.errors.invalid_seller'));
        const { onFinished } = setup();
        fireEvent.change(screen.getByLabelText('Vendedor'), { target: { value: 's1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Asignar' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(/vendedor/i);
        expect(onFinished).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Asignar' })).toBeEnabled();
    });
});
