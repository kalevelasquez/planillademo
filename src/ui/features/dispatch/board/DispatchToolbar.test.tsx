import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { i18nMock } from '../dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { DispatchToolbar } from './DispatchToolbar';

const props = {
    q: '', despachador: '', desde: '', hasta: '', orden: 'antiguos' as const,
    dispatcherOptions: [{ id: 'u1', name: 'Claudia Guevara' }, { id: 'u2', name: 'Alexis' }],
};

describe('DispatchToolbar', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('debounces the search into a single q patch', () => {
        const onChange = vi.fn();
        render(<DispatchToolbar {...props} onChange={onChange} />);
        const input = screen.getByPlaceholderText('dispatch.filters.search');
        fireEvent.change(input, { target: { value: 'M' } });
        fireEvent.change(input, { target: { value: 'Ma' } });
        fireEvent.change(input, { target: { value: 'Maria' } });
        expect(onChange).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(300); });
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith({ q: 'Maria' });
    });

    it('shows the typed text immediately and syncs when the URL q changes externally', () => {
        const { rerender } = render(<DispatchToolbar {...props} q="Maria" onChange={() => {}} />);
        const input = screen.getByPlaceholderText('dispatch.filters.search') as HTMLInputElement;
        expect(input.value).toBe('Maria');
        fireEvent.change(input, { target: { value: 'Mar' } });
        expect(input.value).toBe('Mar');
        rerender(<DispatchToolbar {...props} q="" onChange={() => {}} />);
        expect(input.value).toBe('');
    });

    it('does not fire a pending search after unmount', () => {
        const onChange = vi.fn();
        const { unmount } = render(<DispatchToolbar {...props} onChange={onChange} />);
        fireEvent.change(screen.getByPlaceholderText('dispatch.filters.search'), { target: { value: 'x' } });
        unmount();
        act(() => { vi.advanceTimersByTime(500); });
        expect(onChange).not.toHaveBeenCalled();
    });

    it('lists Todos / Sin despachador / candidates and emits the choice', () => {
        const onChange = vi.fn();
        render(<DispatchToolbar {...props} onChange={onChange} />);
        const select = screen.getByLabelText('dispatch.filters.dispatcher') as HTMLSelectElement;
        expect(Array.from(select.options).map(o => [o.value, o.textContent])).toEqual([
            ['', 'dispatch.filter_all_dispatchers'], ['none', 'dispatch.unassigned'],
            ['u1', 'Claudia Guevara'], ['u2', 'Alexis'],
        ]);
        fireEvent.change(select, { target: { value: 'none' } });
        expect(onChange).toHaveBeenCalledWith({ despachador: 'none' });
        fireEvent.change(select, { target: { value: 'u1' } });
        expect(onChange).toHaveBeenLastCalledWith({ despachador: 'u1' });
    });

    it('offers both sort orders and emits the new one', () => {
        const onChange = vi.fn();
        render(<DispatchToolbar {...props} onChange={onChange} />);
        const select = screen.getByLabelText('dispatch.filters.order') as HTMLSelectElement;
        expect(Array.from(select.options).map(o => o.value)).toEqual(['antiguos', 'recientes']);
        expect(select.value).toBe('antiguos');
        fireEvent.change(select, { target: { value: 'recientes' } });
        expect(onChange).toHaveBeenCalledWith({ orden: 'recientes' });
    });

    it('emits ISO desde/hasta patches from the date fields', () => {
        const onChange = vi.fn();
        render(<DispatchToolbar {...props} onChange={onChange} />);
        fireEvent.change(screen.getByLabelText('dispatch.filters.from'), { target: { value: '01122026' } });
        expect(onChange).toHaveBeenCalledWith({ desde: '2026-12-01' });
        fireEvent.change(screen.getByLabelText('dispatch.filters.to'), { target: { value: '15122026' } });
        expect(onChange).toHaveBeenLastCalledWith({ hasta: '2026-12-15' });
    });
});
