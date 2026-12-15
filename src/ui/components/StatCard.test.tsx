import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatCard } from './StatCard';

describe('StatCard', () => {
    it('renders label, value and hint', () => {
        render(<StatCard label="Stock total" value="1.240" hint="cajas" />);
        expect(screen.getByText('Stock total')).toBeInTheDocument();
        expect(screen.getByText('1.240')).toBeInTheDocument();
        expect(screen.getByText('cajas')).toBeInTheDocument();
    });

    it('accepts a numeric value', () => {
        render(<StatCard label="Lotes" value={42} />);
        expect(screen.getByText('42')).toBeInTheDocument();
    });

    it('uses the neutral token by default and the alert token with tone="alert"', () => {
        const { rerender } = render(<StatCard label="Stock bajo" value="3" />);
        expect(screen.getByText('3').className).toContain('text-heading');
        expect(screen.getByText('3').className).not.toContain('text-status-alert-fg');

        rerender(<StatCard label="Stock bajo" value="3" tone="alert" />);
        expect(screen.getByText('3').className).toContain('text-status-alert-fg');
        expect(screen.getByText('3').className).not.toContain('text-heading');
    });

    it('does not render an empty hint element when there is no hint', () => {
        const { container } = render(<StatCard label="Valor" value="$5" />);
        expect(container.querySelector('[data-testid="stat-hint"]')).toBeNull();
    });

    it('exposes label and value as readable text of one group', () => {
        render(<StatCard label="Valor en bodega" value="$90" />);
        expect(screen.getByRole('group', { name: 'Valor en bodega' })).toHaveTextContent('$90');
    });

    it('uses token colors only (no raw palette classes)', () => {
        const { container } = render(<StatCard label="L" value="1" tone="alert" hint="h" />);
        expect(container.innerHTML).not.toMatch(/(text|bg|border)-(red|gray|slate|blue|green|amber|orange)-\d/);
    });
});
