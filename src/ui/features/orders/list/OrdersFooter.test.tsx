import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OrdersFooter } from './OrdersFooter';

describe('OrdersFooter', () => {
    it('shows "Mostrando X–Y de N" for page 2 of 60 (size 25)', () => {
        render(<OrdersFooter page={2} total={60} pageSize={25} onPageChange={() => {}} />);
        expect(screen.getByText('Mostrando 26–50 de 60')).toBeInTheDocument();
        expect(screen.getByText('Página 2 de 3')).toBeInTheDocument();
    });

    it('prev / next change the page and respect the bounds', () => {
        const onPageChange = vi.fn();
        const { rerender } = render(<OrdersFooter page={2} total={60} pageSize={25} onPageChange={onPageChange} />);
        fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        expect(onPageChange).toHaveBeenLastCalledWith(1);
        fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
        expect(onPageChange).toHaveBeenLastCalledWith(3);
        rerender(<OrdersFooter page={3} total={60} pageSize={25} onPageChange={onPageChange} />);
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        rerender(<OrdersFooter page={1} total={60} pageSize={25} onPageChange={onPageChange} />);
        expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    });

    it('empty total shows 0–0 and disables both buttons', () => {
        render(<OrdersFooter page={1} total={0} pageSize={25} onPageChange={() => {}} />);
        expect(screen.getByText('Mostrando 0–0 de 0')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    });
});
