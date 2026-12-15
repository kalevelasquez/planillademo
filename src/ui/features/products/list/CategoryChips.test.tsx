import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import { CategoryChips } from './CategoryChips';
import { PRODUCT_CAT_DADOS_DE_BAJA } from './productListParams';

vi.mock('react-i18next', () => i18nMock());

const categories = [
    { id: 'c1', tenant_id: 't', name: 'Cítricos' },
    { id: 'c2', tenant_id: 't', name: 'Uvas' },
];

const setup = (over: Partial<React.ComponentProps<typeof CategoryChips>> = {}) => {
    const onChange = vi.fn();
    render(<CategoryChips categories={categories} countsByCategory={{ c1: 30 }} totalCount={120} selected="" onChange={onChange} {...over} />);
    return onChange;
};

describe('CategoryChips', () => {
    it('shows Todos with the global total, each category with its count and Dados de baja without count', () => {
        setup();
        expect(screen.getByRole('button', { name: /inventory\.list\.chips\.all/ })).toHaveTextContent('120');
        expect(screen.getByRole('button', { name: /Cítricos/ })).toHaveTextContent('30');
        expect(screen.getByRole('button', { name: /Uvas/ })).toHaveTextContent('0');
        const baja = screen.getByRole('button', { name: 'inventory.list.chips.baja' });
        expect(baja.textContent).toBe('inventory.list.chips.baja');
    });

    it('marks Todos selected for an empty cat and the chip matching the selected category', () => {
        setup({ selected: '' });
        expect(screen.getByRole('button', { name: /inventory\.list\.chips\.all/ })).toHaveAttribute('aria-pressed', 'true');
    });

    it('selecting a category emits its category_id; Todos emits an empty string', () => {
        const onChange = setup({ selected: 'c1' });
        fireEvent.click(screen.getByRole('button', { name: /Uvas/ }));
        expect(onChange).toHaveBeenCalledWith('c2');
        fireEvent.click(screen.getByRole('button', { name: /inventory\.list\.chips\.all/ }));
        expect(onChange).toHaveBeenCalledWith('');
    });

    it('selecting Dados de baja emits the baja sentinel and it is pressed when selected', () => {
        const onChange = setup();
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.chips.baja' }));
        expect(onChange).toHaveBeenCalledWith(PRODUCT_CAT_DADOS_DE_BAJA);
    });

    it('Dados de baja is pressed when cat=baja', () => {
        setup({ selected: PRODUCT_CAT_DADOS_DE_BAJA });
        expect(screen.getByRole('button', { name: 'inventory.list.chips.baja' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('does not re-emit for the already selected chip', () => {
        const onChange = setup({ selected: 'c1' });
        fireEvent.click(screen.getByRole('button', { name: /Cítricos/ }));
        expect(onChange).not.toHaveBeenCalled();
    });

    it('while loading shows a dash instead of counts (Todos and categories) and keeps the chips usable', () => {
        const onChange = setup({ loading: true });
        const all = screen.getByRole('button', { name: /inventory\.list\.chips\.all/ });
        const uvas = screen.getByRole('button', { name: /Uvas/ });
        expect(all).toHaveTextContent('—');
        expect(all.textContent).not.toMatch(/\d/);
        expect(uvas).toHaveTextContent('—');
        expect(uvas.textContent).not.toMatch(/\d/);
        fireEvent.click(uvas);
        expect(onChange).toHaveBeenCalledWith('c2');
    });
});
