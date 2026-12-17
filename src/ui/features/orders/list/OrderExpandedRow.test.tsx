import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { OrderExpandedRow } from './OrderExpandedRow';
import { makeItem, makeOrder } from './orderListFixtures';

describe('OrderExpandedRow', () => {
    it('lists items with name, caliber, quality, lot and quantity', () => {
        render(<OrderExpandedRow order={makeOrder({ order_items: [makeItem('i1', 'p1', 4, 10, { name: 'Mango Tommy' })] })} />);
        expect(screen.getByText('Mango Tommy')).toBeInTheDocument();
        expect(screen.getByText(/12/)).toBeInTheDocument();
        expect(screen.getByText('L-77')).toBeInTheDocument();
        expect(screen.getByText('4')).toBeInTheDocument();
    });

    it('highlights products without enough stock (shared lot summed) and inactive ones', () => {
        const order = makeOrder({
            order_items: [
                makeItem('i1', 'p1', 6, 10, { name: 'Compartido A' }),
                makeItem('i2', 'p1', 6, 10, { name: 'Compartido B' }),
                makeItem('i3', 'p2', 1, 5, { name: 'Inactivo', status: 'inactive' }),
                makeItem('i4', 'p3', 1, 5, { name: 'Bien' }),
            ],
        });
        render(<OrderExpandedRow order={order} />);
        const rows = screen.getAllByRole('row');
        const byName = (n: string) => rows.find(r => r.textContent?.includes(n))!;
        expect(byName('Compartido A')).toHaveAttribute('data-short', 'true');
        expect(byName('Compartido B')).toHaveAttribute('data-short', 'true');
        expect(byName('Inactivo')).toHaveAttribute('data-short', 'true');
        expect(byName('Bien')).not.toHaveAttribute('data-short');
        expect(screen.getAllByText('Sin stock suficiente').length).toBeGreaterThanOrEqual(3);
    });

    it('shows notes and the delivery address', () => {
        render(<OrderExpandedRow order={makeOrder({ notes: 'Llamar antes' })} />);
        expect(screen.getByText('Llamar antes')).toBeInTheDocument();
        expect(screen.getByText(/Calle 1 #2/)).toBeInTheDocument();
        expect(screen.getByText(/Santa Tecla/)).toBeInTheDocument();
    });

    it('Expansion shows the order address when it has its own (not the customer one)', () => {
        render(<OrderExpandedRow order={makeOrder({ delivery_address: 'Col. Escalón, casa 5' })} />);
        expect(screen.getByText('Col. Escalón, casa 5')).toBeInTheDocument();
        expect(screen.queryByText(/Calle 1 #2/)).not.toBeInTheDocument();
    });

    it('omits the items table when the order has no items loaded', () => {
        render(<OrderExpandedRow order={makeOrder({ order_items: undefined })} />);
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('guest WhatsApp customer: reminds to confirm with the customer before approving', () => {
        const base = makeOrder();
        const order = makeOrder({ customers: { ...(base.customers as object), source: 'whatsapp' } });
        render(<OrderExpandedRow order={order} />);
        expect(screen.getByText('Confirmá con el cliente por WhatsApp antes de aprobar.')).toBeInTheDocument();
    });

    it('registered customer: no confirm-with-customer note', () => {
        render(<OrderExpandedRow order={makeOrder()} />);
        expect(screen.queryByText(/Confirmá con el cliente por WhatsApp/)).not.toBeInTheDocument();
    });
});
