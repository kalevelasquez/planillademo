import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { OrderFailureList } from './OrderFailureList';

describe('OrderFailureList', () => {
    it('renders nothing for an empty list', () => {
        const { container } = render(<OrderFailureList items={[]} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('renders "orderNumber — reason" per item', () => {
        render(<OrderFailureList items={[
            { id: 'a', orderNumber: 'PED-A', reason: 'Motivo A' },
            { id: 'b', orderNumber: 'PED-B', reason: <span>Motivo B</span> },
        ]} />);
        const rows = within(screen.getByRole('list')).getAllByRole('listitem');
        expect(rows).toHaveLength(2);
        expect(within(rows[0]).getByText('PED-A')).toBeInTheDocument();
        expect(within(rows[0]).getByText('Motivo A')).toBeInTheDocument();
        expect(within(rows[1]).getByText('Motivo B')).toBeInTheDocument();
    });
});
