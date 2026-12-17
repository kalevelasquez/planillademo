import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { i18nMock, makeDispatchOrder } from '../dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { DispatchPanel, type DispatchPanelProps } from './DispatchPanel';

const make = (over: Parameters<typeof makeDispatchOrder>[0] = {}) =>
    makeDispatchOrder({
        creator: { full_name: 'Vera Vendedora' },
        notes: 'Nada más',
        ...over,
    });

const props = (over: Partial<DispatchPanelProps> = {}): DispatchPanelProps => ({
    order: make(),
    canDispatch: true,
    canCancel: true,
    canAssign: false,
    dispatcherOptions: [],
    isAssigning: false,
    isProcessing: false,
    onAction: vi.fn(),
    onAssignDispatcher: vi.fn(),
    onClose: vi.fn(),
    ...over,
});

const OPTIONS = [{ id: 'u-1', name: 'Claudia Guevara' }, { id: 'u-2', name: 'Diego Despacha' }];
const dispatcherSelect = () => screen.queryByRole('combobox', { name: 'dispatch.panel.assignLabel' });
const optionTexts = (select: HTMLElement) => within(select).getAllByRole('option').map(o => o.textContent);

describe('DispatchPanel content', () => {
    it('header: status badge, received date, customer, folio, seller and fixed cash on delivery', () => {
        render(<DispatchPanel {...props()} />);
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getByText('status.approved')).toBeInTheDocument();
        expect(within(dialog).getByText(/dispatch\.panel\.receivedOn/)).toBeInTheDocument();
        expect(within(dialog).getByText('Alexis')).toBeInTheDocument();
        expect(within(dialog).getByText('0025')).toBeInTheDocument();
        expect(within(dialog).getByText('Vera Vendedora')).toBeInTheDocument();
        expect(within(dialog).getByText('$190.00')).toBeInTheDocument();
        expect(within(dialog).getByText('dispatch.panel.cod')).toBeInTheDocument();
    });

    it('the dialog accessible name is the customer name only (not the whole header block)', () => {
        render(<DispatchPanel {...props()} />);
        expect(screen.getByRole('dialog', { name: 'Alexis' })).toBeInTheDocument();
    });

    it('order address wins: shown instead of the customer address and used for the map link', () => {
        render(<DispatchPanel {...props({ order: make({ delivery_address: 'Col. Escalón, casa 5' }) })} />);
        expect(screen.getByText(/Col\. Escalón, casa 5/)).toBeInTheDocument();
        expect(screen.queryByText(/Calle 1/)).not.toBeInTheDocument();
        const href = screen.getByRole('link', { name: 'dispatch.panel.openMap' }).getAttribute('href') ?? '';
        expect(href).toContain(encodeURIComponent('Col. Escalón, casa 5'));
        expect(href).not.toContain('Santa%20Tecla');
    });

    it('order address without customer address: still shows the address and the map link', () => {
        const order = make({ delivery_address: 'Calle 9' });
        order.customers = { ...order.customers!, address: null, municipality: null, department: null };
        render(<DispatchPanel {...props({ order })} />);
        expect(screen.getByText('Calle 9')).toBeInTheDocument();
        expect(screen.queryByText('dispatch.panel.noAddress')).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'dispatch.panel.openMap' })).toBeInTheDocument();
    });

    it('address with a "open in map" link in a new tab (noopener noreferrer)', () => {
        render(<DispatchPanel {...props()} />);
        expect(screen.getByText(/Calle 1/)).toBeInTheDocument();
        const link = screen.getByRole('link', { name: 'dispatch.panel.openMap' });
        expect(link.getAttribute('href')).toContain('https://www.google.com/maps/search/?api=1&query=');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('contact: WhatsApp chat link and tel: link', () => {
        render(<DispatchPanel {...props()} />);
        expect(screen.getByRole('link', { name: 'dispatch.panel.whatsapp' }).getAttribute('href')).toMatch(/wa\.me\/50377778888$/);
        expect(screen.getByRole('link', { name: 'dispatch.panel.call' })).toHaveAttribute('href', 'tel:+50377778888');
    });

    it('missing address / phone / notes degrade without error', () => {
        const order = make({ notes: undefined });
        order.customers = { ...order.customers!, address: null, phone: null, municipality: null, department: null };
        render(<DispatchPanel {...props({ order })} />);
        expect(screen.getByText('dispatch.panel.noAddress')).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'dispatch.panel.openMap' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'dispatch.panel.whatsapp' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'dispatch.panel.call' })).not.toBeInTheDocument();
        expect(screen.getByText('dispatch.panel.noPhone')).toBeInTheDocument();
        expect(screen.queryByText('dispatch.panel.notes')).not.toBeInTheDocument();
    });

    it('notes section only when present', () => {
        render(<DispatchPanel {...props()} />);
        expect(screen.getByText('dispatch.panel.notes')).toBeInTheDocument();
        expect(screen.getByText(/Nada más/)).toBeInTheDocument();
    });

    it('goods table with the loaded counter', () => {
        render(<DispatchPanel {...props()} />);
        expect(screen.getByText('Aguacate Hass')).toBeInTheDocument();
        expect(screen.getByText('dispatch.panel.loaded|loaded=0,total=1')).toBeInTheDocument();
    });

    it('dispatcher is READ-ONLY plain text: name when assigned, "sin despachador" otherwise', () => {
        const { rerender } = render(<DispatchPanel {...props({ order: make({ dispatcherName: 'Claudia Guevara' }) })} />);
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getByText('Claudia Guevara')).toBeInTheDocument();
        expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument();
        rerender(<DispatchPanel {...props()} />);
        expect(within(screen.getByRole('dialog')).getByText('dispatch.unassigned')).toBeInTheDocument();
        expect(within(screen.getByRole('dialog')).queryByRole('combobox')).not.toBeInTheDocument();
    });

    it('switching to another order resets the loaded checkboxes', () => {
        const { rerender } = render(<DispatchPanel {...props({ order: make({ id: 'a' }) })} />);
        fireEvent.click(screen.getByRole('checkbox'));
        expect(screen.getByText('dispatch.panel.loaded|loaded=1,total=1')).toBeInTheDocument();
        rerender(<DispatchPanel {...props({ order: make({ id: 'b' }) })} />);
        expect(screen.getByText('dispatch.panel.loaded|loaded=0,total=1')).toBeInTheDocument();
    });

    it('close button calls onClose', () => {
        const onClose = vi.fn();
        render(<DispatchPanel {...props({ onClose })} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.panel.close' }));
        expect(onClose).toHaveBeenCalled();
    });
});

describe('DispatchPanel dispatcher select (R3b)', () => {
    it('canAssign + Approved: editable select with "sin despachador" first, then the options', () => {
        render(<DispatchPanel {...props({ canAssign: true, dispatcherOptions: OPTIONS })} />);
        const select = dispatcherSelect()!;
        expect(select).toBeInTheDocument();
        expect(select).not.toBeDisabled();
        expect(optionTexts(select)).toEqual(['dispatch.unassigned', 'Claudia Guevara', 'Diego Despacha']);
        expect(select).toHaveValue('');
    });

    it('shows the current dispatcher as selected', () => {
        render(<DispatchPanel {...props({ canAssign: true, dispatcherOptions: OPTIONS, order: make({ dispatcherName: 'Claudia Guevara' }) })} />);
        expect(dispatcherSelect()).toHaveValue('u-1');
    });

    it('In Preparation: no "sin despachador" option (cannot unassign)', () => {
        render(<DispatchPanel {...props({
            canAssign: true, dispatcherOptions: OPTIONS, order: make({ status: 'In Preparation', dispatcherName: 'Claudia Guevara' }),
        })} />);
        expect(optionTexts(dispatcherSelect()!)).toEqual(['Claudia Guevara', 'Diego Despacha']);
    });

    it('choosing a dispatcher calls onAssignDispatcher(order, id); the empty option sends null', () => {
        const onAssignDispatcher = vi.fn();
        const order = make({ dispatcherName: 'Claudia Guevara' });
        render(<DispatchPanel {...props({ canAssign: true, dispatcherOptions: OPTIONS, order, onAssignDispatcher })} />);
        fireEvent.change(dispatcherSelect()!, { target: { value: 'u-2' } });
        expect(onAssignDispatcher).toHaveBeenLastCalledWith(order, 'u-2');
        fireEvent.change(dispatcherSelect()!, { target: { value: '' } });
        expect(onAssignDispatcher).toHaveBeenLastCalledWith(order, null);
    });

    it('while the RPC runs: disabled, shows the pending value, and reverts to the order value afterwards (not optimistic)', () => {
        const order = make({ dispatcherName: 'Claudia Guevara' });
        const { rerender } = render(<DispatchPanel {...props({ canAssign: true, dispatcherOptions: OPTIONS, order })} />);
        fireEvent.change(dispatcherSelect()!, { target: { value: 'u-2' } });
        rerender(<DispatchPanel {...props({ canAssign: true, dispatcherOptions: OPTIONS, order, isAssigning: true })} />);
        expect(dispatcherSelect()).toBeDisabled();
        expect(dispatcherSelect()).toHaveValue('u-2');
        rerender(<DispatchPanel {...props({ canAssign: true, dispatcherOptions: OPTIONS, order, isAssigning: false })} />);
        expect(dispatcherSelect()).not.toBeDisabled();
        expect(dispatcherSelect()).toHaveValue('u-1');
    });

    it('a current dispatcher missing from the options (inactive) appears as a disabled option', () => {
        render(<DispatchPanel {...props({
            canAssign: true, dispatcherOptions: [OPTIONS[1]], order: make({ dispatcherName: 'Claudia Guevara' }),
        })} />);
        const select = dispatcherSelect()!;
        expect(select).toHaveValue('u-1');
        const ghost = within(select).getByRole('option', { name: 'Claudia Guevara' });
        expect(ghost).toBeDisabled();
    });

    it.each(['Delivered', 'Cancelled', 'Pending'])('%s: read-only text even with canAssign', status => {
        render(<DispatchPanel {...props({ canAssign: true, dispatcherOptions: OPTIONS, order: make({ status, dispatcherName: 'Claudia Guevara' }) })} />);
        expect(dispatcherSelect()).not.toBeInTheDocument();
        expect(screen.getByText('Claudia Guevara')).toBeInTheDocument();
    });

    it('without canAssign: read-only text (despachador role)', () => {
        render(<DispatchPanel {...props({ canAssign: false, dispatcherOptions: OPTIONS, order: make({ dispatcherName: 'Claudia Guevara' }) })} />);
        expect(dispatcherSelect()).not.toBeInTheDocument();
        expect(screen.getByText('Claudia Guevara')).toBeInTheDocument();
    });
});

describe('DispatchPanel footer actions', () => {
    it('Approved: primary "Empezar a preparar" calls onAction', () => {
        const onAction = vi.fn();
        const order = make();
        render(<DispatchPanel {...props({ order, onAction })} />);
        fireEvent.click(screen.getByRole('button', { name: /dispatch\.actions\.startPreparation/ }));
        expect(onAction).toHaveBeenCalledWith('startPreparation', order);
    });

    it('In Preparation: primary is "Confirmar entrega"', () => {
        const onAction = vi.fn();
        const order = make({ status: 'In Preparation' });
        render(<DispatchPanel {...props({ order, onAction })} />);
        fireEvent.click(screen.getByRole('button', { name: /dispatch\.actions\.confirmDelivery/ }));
        expect(onAction).toHaveBeenCalledWith('confirmDelivery', order);
        expect(screen.queryByRole('button', { name: /dispatch\.actions\.startPreparation/ })).not.toBeInTheDocument();
    });

    it.each(['Delivered', 'Cancelled', 'Pending'])('%s: no primary action', status => {
        render(<DispatchPanel {...props({ order: make({ status }) })} />);
        expect(screen.queryByRole('button', { name: /dispatch\.actions\.(startPreparation|confirmDelivery)/ })).not.toBeInTheDocument();
    });

    it('without canDispatch the workflow primary is hidden', () => {
        render(<DispatchPanel {...props({ canDispatch: false })} />);
        expect(screen.queryByRole('button', { name: /dispatch\.actions\.startPreparation/ })).not.toBeInTheDocument();
    });

    it('is disabled while the order is being processed (a double click sends nothing)', () => {
        const onAction = vi.fn();
        render(<DispatchPanel {...props({ isProcessing: true, onAction })} />);
        const primary = screen.getByRole('button', { name: /dispatch\.actions\.startPreparation/ });
        expect(primary).toBeDisabled();
        fireEvent.click(primary);
        fireEvent.click(primary);
        expect(onAction).not.toHaveBeenCalled();
    });

    it('"..." menu: rest of the actions without "Ver detalle"; cancel gated by canCancel', () => {
        const onAction = vi.fn();
        const order = make();
        const { rerender } = render(<DispatchPanel {...props({ order, onAction })} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.panel.menu' }));
        const items = screen.getAllByRole('menuitem').map(i => i.textContent);
        expect(items).toEqual(['dispatch.actions.viewPdf', 'dispatch.actions.cancel']);
        fireEvent.click(screen.getByRole('menuitem', { name: 'dispatch.actions.cancel' }));
        expect(onAction).toHaveBeenCalledWith('cancel', order);

        rerender(<DispatchPanel {...props({ order, onAction, canCancel: false })} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.panel.menu' }));
        expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual(['dispatch.actions.viewPdf']);
    });

    it('the menu is elevated above the panel (z-[70])', () => {
        render(<DispatchPanel {...props()} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.panel.menu' }));
        expect(screen.getByRole('menu').className).toContain('z-[70]');
    });
});
