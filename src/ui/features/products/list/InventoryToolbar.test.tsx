import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import { InventoryToolbar, SEARCH_DEBOUNCE_MS } from './InventoryToolbar';

vi.mock('react-i18next', () => i18nMock());

const input = () => screen.getByRole('searchbox', { name: 'inventory.list.search.label' });
const sortSelect = () => screen.getByRole('combobox', { name: 'inventory.list.sort.label' });

describe('InventoryToolbar', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('debounces the search (300 ms) and resets the page to 1', () => {
        const onChange = vi.fn();
        render(<InventoryToolbar q="" orden="menos-stock" onChange={onChange} />);

        fireEvent.change(input(), { target: { value: 'li' } });
        fireEvent.change(input(), { target: { value: 'lim' } });
        act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1); });
        expect(onChange).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(1); });

        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith({ q: 'lim', page: 1 });
        expect(SEARCH_DEBOUNCE_MS).toBe(300);
    });

    it('shows what is being typed immediately (draft) and the URL value otherwise', () => {
        const { rerender } = render(<InventoryToolbar q="uva" orden="menos-stock" onChange={() => {}} />);
        expect(input()).toHaveValue('uva');
        fireEvent.change(input(), { target: { value: 'uvas' } });
        expect(input()).toHaveValue('uvas');
        // cambio externo de q (p. ej. boton atras): reemplaza el borrador
        rerender(<InventoryToolbar q="pera" orden="menos-stock" onChange={() => {}} />);
        expect(input()).toHaveValue('pera');
    });

    it('offers the three server sorts with the current one selected and emits {orden, page:1}', () => {
        const onChange = vi.fn();
        render(<InventoryToolbar q="" orden="mas-dias" onChange={onChange} />);
        expect(sortSelect()).toHaveValue('mas-dias');
        expect(screen.getAllByRole('option').map(o => o.getAttribute('value'))).toEqual(['menos-stock', 'mas-dias', 'reciente']);
        fireEvent.change(sortSelect(), { target: { value: 'reciente' } });
        expect(onChange).toHaveBeenCalledWith({ orden: 'reciente', page: 1 });
    });

    it('does not fire a pending search after unmount', () => {
        const onChange = vi.fn();
        const { unmount } = render(<InventoryToolbar q="" orden="menos-stock" onChange={onChange} />);
        fireEvent.change(input(), { target: { value: 'x' } });
        unmount();
        act(() => { vi.advanceTimersByTime(1000); });
        expect(onChange).not.toHaveBeenCalled();
    });
});
