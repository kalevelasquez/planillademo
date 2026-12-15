import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FilterChips, type FilterChipOption } from './FilterChips';

const options: FilterChipOption[] = [
    { value: 'all', label: 'Todos', count: 120 },
    { value: 'citricos', label: 'Cítricos', count: 30 },
];

describe('FilterChips', () => {
    it('marks the selected chip with aria-pressed and shows counts', () => {
        render(<FilterChips options={options} selected="all" onChange={() => {}} />);
        const todos = screen.getByRole('button', { name: /Todos/ });
        const citricos = screen.getByRole('button', { name: /Cítricos/ });
        expect(todos).toHaveAttribute('aria-pressed', 'true');
        expect(citricos).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByText('120')).toBeInTheDocument();
        expect(screen.getByText('30')).toBeInTheDocument();
    });

    it('calls onChange once with the value of another chip', () => {
        const onChange = vi.fn();
        render(<FilterChips options={options} selected="all" onChange={onChange} />);
        fireEvent.click(screen.getByRole('button', { name: /Cítricos/ }));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith('citricos');
    });

    it('does not call onChange when the selected chip is clicked', () => {
        const onChange = vi.fn();
        render(<FilterChips options={options} selected="all" onChange={onChange} />);
        fireEvent.click(screen.getByRole('button', { name: /Todos/ }));
        expect(onChange).not.toHaveBeenCalled();
    });

    it('shows only the label when count is omitted (0 is still shown)', () => {
        render(<FilterChips options={[{ value: 'baja', label: 'Dados de baja' }, { value: 'z', label: 'Cero', count: 0 }]} selected="baja" onChange={() => {}} />);
        expect(screen.getByRole('button', { name: 'Dados de baja' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Cero/ })).toHaveTextContent('0');
    });

    it('uses native buttons (keyboard operable) inside a labelled group', () => {
        render(<FilterChips options={options} selected="all" onChange={() => {}} ariaLabel="Categorías" />);
        expect(screen.getByRole('group', { name: 'Categorías' })).toBeInTheDocument();
        screen.getAllByRole('button').forEach(b => expect(b.tagName).toBe('BUTTON'));
    });
});
