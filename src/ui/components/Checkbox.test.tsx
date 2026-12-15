import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Checkbox } from './Checkbox';

describe('Checkbox', () => {
    it('is controlled by checked and exposes an accessible label', () => {
        const { rerender } = render(<Checkbox checked={false} onChange={() => {}} aria-label="Seleccionar" />);
        const box = screen.getByRole('checkbox', { name: 'Seleccionar' }) as HTMLInputElement;
        expect(box.checked).toBe(false);
        rerender(<Checkbox checked onChange={() => {}} aria-label="Seleccionar" />);
        expect(box.checked).toBe(true);
    });

    it('calls onChange with the next boolean', () => {
        const onChange = vi.fn();
        render(<Checkbox checked={false} onChange={onChange} aria-label="x" />);
        fireEvent.click(screen.getByRole('checkbox'));
        expect(onChange).toHaveBeenCalledWith(true);
    });

    it('sets the indeterminate property and aria-checked mixed', () => {
        const { rerender } = render(<Checkbox checked={false} indeterminate onChange={() => {}} aria-label="x" />);
        const box = screen.getByRole('checkbox') as HTMLInputElement;
        expect(box.indeterminate).toBe(true);
        expect(box).toHaveAttribute('aria-checked', 'mixed');
        rerender(<Checkbox checked={false} onChange={() => {}} aria-label="x" />);
        expect(box.indeterminate).toBe(false);
    });

    it('does not fire when disabled', () => {
        const onChange = vi.fn();
        render(<Checkbox checked={false} disabled onChange={onChange} aria-label="x" />);
        const box = screen.getByRole('checkbox');
        expect(box).toBeDisabled();
        fireEvent.click(box);
        expect(onChange).not.toHaveBeenCalled();
    });

    it('renders a visible label when provided', () => {
        render(<Checkbox checked={false} onChange={() => {}} label="Todos" />);
        expect(screen.getByLabelText('Todos')).toBeInTheDocument();
    });
});
