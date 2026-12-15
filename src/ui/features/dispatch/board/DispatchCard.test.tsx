import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { i18nMock, makeDispatchOrder } from '../dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { DispatchCard } from './DispatchCard';

const base = { isOpen: false, canDispatch: true, canCancel: true, onOpen: () => {}, onAction: () => {} };

describe('DispatchCard', () => {
    it('shows customer, short folio with the tail highlighted and the goods summary', () => {
        render(<DispatchCard order={makeDispatchOrder()} {...base} />);
        expect(screen.getByText('Alexis')).toBeInTheDocument();
        const tail = screen.getByText('0025');
        expect(tail.className).toContain('font-bold');
        expect(tail.parentElement).toHaveTextContent('PED-20261203-0025');
        expect(screen.getByText(/dispatch\.card\.boxes\|count=5,name=Aguacate Hass/)).toBeInTheDocument();
    });

    it('summarizes several products as a count', () => {
        const order = makeDispatchOrder({
            items: [{ id: 'a', quantity: 2, name: 'Mango' }, { id: 'b', quantity: 3, name: 'Piña' }],
        });
        render(<DispatchCard order={order} {...base} />);
        expect(screen.getByText(/dispatch\.card\.products\|count=2,names=Mango, Piña/)).toBeInTheDocument();
    });

    it('shows "Despacha: <name>" when assigned', () => {
        render(<DispatchCard order={makeDispatchOrder({ dispatcherName: 'Claudia Guevara' })} {...base} />);
        expect(screen.getByText('dispatch.card.dispatches')).toBeInTheDocument();
        const name = screen.getByText('Claudia Guevara');
        expect(name.className).toContain('font-bold');
        expect(screen.queryByText('dispatch.unassigned')).not.toBeInTheDocument();
    });

    it('shows "Sin despachador" in alert style when handled_by is empty', () => {
        render(<DispatchCard order={makeDispatchOrder({ handled_by: null })} {...base} />);
        const flag = screen.getByText('dispatch.unassigned');
        expect(flag.className).toContain('text-status-alert-fg');
        expect(screen.queryByText('dispatch.card.dispatches')).not.toBeInTheDocument();
    });

    it('highlights the border when its panel is open', () => {
        const { rerender } = render(<DispatchCard order={makeDispatchOrder()} {...base} />);
        const card = screen.getByTestId('dispatch-card');
        expect(card.classList.contains('border-primary')).toBe(false);
        rerender(<DispatchCard order={makeDispatchOrder()} {...base} isOpen />);
        expect(screen.getByTestId('dispatch-card').classList.contains('border-primary')).toBe(true);
    });

    it('opens the panel on card click', () => {
        const onOpen = vi.fn();
        const order = makeDispatchOrder();
        render(<DispatchCard order={order} {...base} onOpen={onOpen} />);
        fireEvent.click(screen.getByText('Alexis'));
        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onOpen).toHaveBeenCalledWith(order);
    });

    it('opens the menu from "..." in the matrix order WITHOUT opening the panel', () => {
        const onOpen = vi.fn();
        render(<DispatchCard order={makeDispatchOrder()} {...base} onOpen={onOpen} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.card.menu' }));
        const items = within(screen.getByRole('menu')).getAllByRole('menuitem').map(i => i.textContent);
        expect(items).toEqual([
            'dispatch.actions.startPreparation', 'dispatch.actions.viewDetail',
            'dispatch.actions.viewPdf', 'dispatch.actions.cancel',
        ]);
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('selecting a menu action emits it with the order and does not open the panel', () => {
        const onOpen = vi.fn();
        const onAction = vi.fn();
        const order = makeDispatchOrder();
        render(<DispatchCard order={order} {...base} onOpen={onOpen} onAction={onAction} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.card.menu' }));
        fireEvent.click(screen.getByRole('menuitem', { name: /startPreparation/ }));
        expect(onAction).toHaveBeenCalledWith('startPreparation', order);
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('hides cancel without canCancel and next-step actions without canDispatch', () => {
        render(<DispatchCard order={makeDispatchOrder({ status: 'In Preparation' })} {...base} canCancel={false} canDispatch={false} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.card.menu' }));
        const items = screen.getAllByRole('menuitem').map(i => i.textContent);
        expect(items).toEqual(['dispatch.actions.viewDetail', 'dispatch.actions.viewPdf']);
    });
});
