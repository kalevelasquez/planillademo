import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { OrdersToolbar } from './OrdersToolbar';
import { DEFAULT_ORDER_LIST_PARAMS, type OrderListParams } from './orderListParams';

const SELLERS = [{ id: 'u1', name: 'Ana Vendedora' }, { id: 'u2', name: 'Beto' }];
const setup = (over: Partial<OrderListParams> = {}) => {
    const onChange = vi.fn();
    const onClear = vi.fn();
    const utils = render(
        <OrdersToolbar params={{ ...DEFAULT_ORDER_LIST_PARAMS, ...over }} sellers={SELLERS} onChange={onChange} onClear={onClear} />
    );
    return { onChange, onClear, ...utils };
};

describe('OrdersToolbar', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('debounces the search: writes q + page=1 once after the delay', () => {
        const { onChange } = setup({ page: 3 });
        const input = screen.getByRole('searchbox');
        fireEvent.change(input, { target: { value: 'an' } });
        fireEvent.change(input, { target: { value: 'ana' } });
        expect(onChange).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(400); });
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith({ q: 'ana', page: 1 });
        expect((input as HTMLInputElement).value).toBe('ana');
    });

    it('shows the URL q value and follows external changes (clear filters)', () => {
        const { rerender, onChange, onClear } = setup({ q: 'foo' });
        expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('foo');
        rerender(<OrdersToolbar params={{ ...DEFAULT_ORDER_LIST_PARAMS, q: '' }} sellers={SELLERS} onChange={onChange} onClear={onClear} />);
        expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    });

    it('Canal select offers Todos/Web/WhatsApp and resets the page', () => {
        const { onChange } = setup();
        const select = screen.getByLabelText('Canal');
        expect(Array.from((select as HTMLSelectElement).options).map(o => o.value)).toEqual(['todos', 'web', 'whatsapp']);
        fireEvent.change(select, { target: { value: 'web' } });
        expect(onChange).toHaveBeenCalledWith({ canal: 'web', page: 1 });
    });

    it('date range inputs write desde / hasta', () => {
        const { onChange } = setup();
        fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-01-05' } });
        expect(onChange).toHaveBeenLastCalledWith({ desde: '2026-01-05', page: 1 });
        fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-01-09' } });
        expect(onChange).toHaveBeenLastCalledWith({ hasta: '2026-01-09', page: 1 });
    });

    it('Vendedor select lists sellers plus "Sin asignar" (none)', () => {
        const { onChange } = setup();
        const select = screen.getByLabelText('Vendedor') as HTMLSelectElement;
        expect(Array.from(select.options).map(o => o.value)).toEqual(['', 'none', 'u1', 'u2']);
        expect(screen.getByRole('option', { name: 'Sin asignar' })).toBeInTheDocument();
        fireEvent.change(select, { target: { value: 'none' } });
        expect(onChange).toHaveBeenCalledWith({ vendedor: 'none', page: 1 });
    });

    it('clear filters only appears with active filters and calls onClear', () => {
        const first = setup();
        expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).not.toBeInTheDocument();
        first.unmount();
        const { onClear } = setup({ canal: 'web' });
        fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
        expect(onClear).toHaveBeenCalledTimes(1);
    });
});
