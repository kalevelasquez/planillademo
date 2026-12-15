import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Tabs, type TabItem } from './Tabs';

const ITEMS: TabItem[] = [
    { key: 'a', label: 'Por aprobar', count: 3 },
    { key: 'b', label: 'Borrador', count: 0 },
    { key: 'c', label: 'Todos', count: 1234 },
    { key: 'd', label: 'Sin conteo' },
];

describe('Tabs', () => {
    it('renders a tablist with tabs and marks the active one', () => {
        render(<Tabs items={ITEMS} value="b" onChange={() => {}} ariaLabel="Estados" />);
        expect(screen.getByRole('tablist', { name: 'Estados' })).toBeInTheDocument();
        const tabs = screen.getAllByRole('tab');
        expect(tabs).toHaveLength(4);
        expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
        expect(tabs[0]).toHaveAttribute('aria-selected', 'false');
        expect(tabs[1]).toHaveAttribute('tabindex', '0');
        expect(tabs[0]).toHaveAttribute('tabindex', '-1');
    });

    it('shows count pills via formatBadgeCount (hidden for 0/undefined, capped at 99+)', () => {
        render(<Tabs items={ITEMS} value="a" onChange={() => {}} />);
        expect(screen.getByText('3')).toBeInTheDocument();
        expect(screen.getByText('99+')).toBeInTheDocument();
        expect(screen.queryByText('0')).not.toBeInTheDocument();
    });

    it('calls onChange with the key on click', () => {
        const onChange = vi.fn();
        render(<Tabs items={ITEMS} value="a" onChange={onChange} />);
        fireEvent.click(screen.getByRole('tab', { name: /Todos/ }));
        expect(onChange).toHaveBeenCalledWith('c');
    });

    it('moves with ArrowRight / ArrowLeft wrapping around, Home and End', () => {
        const onChange = vi.fn();
        render(<Tabs items={ITEMS} value="a" onChange={onChange} />);
        const tabs = screen.getAllByRole('tab');
        fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
        expect(onChange).toHaveBeenLastCalledWith('b');
        fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
        expect(onChange).toHaveBeenLastCalledWith('d');
        fireEvent.keyDown(tabs[0], { key: 'End' });
        expect(onChange).toHaveBeenLastCalledWith('d');
        fireEvent.keyDown(tabs[3], { key: 'Home' });
        expect(onChange).toHaveBeenLastCalledWith('a');
    });

    it('is horizontally scrollable', () => {
        render(<Tabs items={ITEMS} value="a" onChange={() => {}} />);
        expect(screen.getByRole('tablist').className).toContain('overflow-x-auto');
    });
});
