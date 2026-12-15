import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OrderCard, type OrderCardProps } from './OrderCard';
import { ALL_PERMS, NOW, makeOrder } from './orderListFixtures';

const setup = (over: Partial<OrderCardProps> = {}) => {
    const handlers = { onToggleSelect: vi.fn(), onToggleExpand: vi.fn(), onAction: vi.fn() };
    const order = makeOrder();
    const props: OrderCardProps = {
        order, now: NOW, variant: 'pending', ...ALL_PERMS, selected: false, expanded: false, ...handlers, ...over,
    };
    render(<OrderCard {...props} />);
    return { ...handlers, order: props.order };
};

describe('OrderCard', () => {
    it('shows folio, customer, channel, waiting and availability for Por aprobar', () => {
        setup();
        expect(screen.getByText('PED-001')).toBeInTheDocument();
        expect(screen.getByText('Tienda Ana')).toBeInTheDocument();
        expect(screen.getByText('Web')).toBeInTheDocument();
        expect(screen.getByText('2 h')).toBeInTheDocument();
        expect(screen.getByText('Todo disponible')).toBeInTheDocument();
    });

    it('"all" variant shows status and total instead of availability', () => {
        setup({ variant: 'all', order: makeOrder({ status: 'Approved', total_amount: 40 }) });
        expect(screen.getByText('$40.00')).toBeInTheDocument();
        expect(screen.queryByText('Todo disponible')).not.toBeInTheDocument();
    });

    it('checkbox only for web Pending with canApprove', () => {
        setup();
        const box = screen.getByRole('checkbox', { name: 'Seleccionar pedido PED-001' });
        fireEvent.click(box);
        expect(box).toBeInTheDocument();
    });

    it('no checkbox without canApprove or for non-web pending', () => {
        setup({ canApprove: false });
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('selection and expansion callbacks', () => {
        const { onToggleSelect, onToggleExpand, order } = setup();
        fireEvent.click(screen.getByRole('checkbox'));
        expect(onToggleSelect).toHaveBeenCalledWith(order.id);
        fireEvent.click(screen.getByRole('button', { name: 'Ver productos del pedido PED-001' }));
        expect(onToggleExpand).toHaveBeenCalledWith(order.id);
    });

    it('expands inline with the items', () => {
        setup({ expanded: true });
        expect(screen.getByText('Mango p1')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Ocultar productos del pedido PED-001' })).toHaveAttribute('aria-expanded', 'true');
    });

    it('uses a bottom sheet for the action menu', () => {
        const { onAction, order } = setup();
        fireEvent.click(screen.getByRole('button', { name: 'Acciones del pedido' }));
        expect(screen.getByRole('menu').getAttribute('data-presentation')).toBe('sheet');
        fireEvent.click(screen.getByRole('menuitem', { name: 'Rechazar' }));
        expect(onAction).toHaveBeenCalledWith('reject', order);
    });

    it('"all" variant has no expand affordance', () => {
        setup({ variant: 'all', order: makeOrder({ status: 'Approved' }) });
        expect(screen.queryByRole('button', { name: /Ver productos del pedido/ })).not.toBeInTheDocument();
        expect(screen.getByText('PED-001')).toBeInTheDocument();
    });
});
