import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { i18nMock, makeDispatchOrder } from '../dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { DispatchColumn } from './DispatchColumn';

const base = {
    orders: [] as ReturnType<typeof makeDispatchOrder>[],
    count: 0, isLoading: false, isLoadingMore: false, error: null as unknown,
    isFiltered: false, hasDateRange: false, selectedId: '', canDispatch: true, canCancel: true,
    onOpen: () => {}, onAction: () => {}, onLoadMore: () => {}, onRetry: () => {},
};
const orders = (n: number, status = 'Approved') =>
    Array.from({ length: n }, (_, i) => makeDispatchOrder({ id: `o-${i}`, status, order_number: `PED-1-${String(i).padStart(4, '0')}`, customerName: `Cliente ${i}` }));

describe('DispatchColumn', () => {
    it('renders title, subtitle and the REAL counter (not the loaded length)', () => {
        render(<DispatchColumn column="por-preparar" {...base} orders={orders(10)} count={23} />);
        const col = screen.getByTestId('dispatch-column-por-preparar');
        expect(within(col).getByRole('heading', { name: 'dispatch.board.porPreparar.title' })).toBeInTheDocument();
        expect(within(col).getByText('dispatch.board.porPreparar.subtitle')).toBeInTheDocument();
        expect(within(col).getByText('23')).toBeInTheDocument();
        expect(within(col).getAllByTestId('dispatch-card')).toHaveLength(10);
    });

    it.each([
        ['por-preparar', 'approved'],
        ['en-preparacion', 'preparing'],
        ['entregados', 'ok'],
    ] as const)('uses the shared status tone literal classes for %s', (column, tone) => {
        render(<DispatchColumn column={column} {...base} count={3} />);
        const pill = screen.getByTestId(`dispatch-count-${column}`);
        expect(pill.className).toContain(`bg-status-${tone}-bg`);
        expect(pill.className).toContain(`text-status-${tone}-fg`);
    });

    it('Entregados subtitle switches to the range wording when a date range is set', () => {
        const { rerender } = render(<DispatchColumn column="entregados" {...base} />);
        expect(screen.getByText('dispatch.board.entregados.subtitle')).toBeInTheDocument();
        rerender(<DispatchColumn column="entregados" {...base} hasDateRange />);
        expect(screen.getByText('dispatch.board.entregados.subtitleRange')).toBeInTheDocument();
        expect(screen.queryByText('dispatch.board.entregados.subtitle')).not.toBeInTheDocument();
    });

    it('shows "+N más" with N = count - loaded and loads only this column', () => {
        const onLoadMore = vi.fn();
        render(<DispatchColumn column="por-preparar" {...base} orders={orders(10)} count={23} onLoadMore={onLoadMore} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.board.more|count=13' }));
        expect(onLoadMore).toHaveBeenCalledWith('por-preparar');
    });

    it('hides "+N más" when everything is loaded', () => {
        render(<DispatchColumn column="por-preparar" {...base} orders={orders(5)} count={5} />);
        expect(screen.queryByRole('button', { name: /dispatch\.board\.more/ })).not.toBeInTheDocument();
    });

    it('disables the load-more button while loading more', () => {
        render(<DispatchColumn column="por-preparar" {...base} orders={orders(10)} count={23} isLoadingMore />);
        expect(screen.getByRole('button', { name: 'dispatch.board.loadingMore' })).toBeDisabled();
    });

    it('shows skeletons while loading and no cards/empty message', () => {
        render(<DispatchColumn column="por-preparar" {...base} isLoading />);
        const col = screen.getByTestId('dispatch-column-por-preparar');
        expect(col).toHaveAttribute('aria-busy', 'true');
        expect(within(col).getAllByTestId('dispatch-card-skeleton').length).toBeGreaterThan(0);
        expect(within(col).queryByText('dispatch.board.empty')).not.toBeInTheDocument();
    });

    it('empty state distinguishes filtered from nothing', () => {
        const { rerender } = render(<DispatchColumn column="en-preparacion" {...base} />);
        expect(screen.getByText('dispatch.board.empty')).toBeInTheDocument();
        rerender(<DispatchColumn column="en-preparacion" {...base} isFiltered />);
        expect(screen.getByText('dispatch.board.emptyFiltered')).toBeInTheDocument();
    });

    it('shows an error banner with retry for this column', () => {
        const onRetry = vi.fn();
        render(<DispatchColumn column="entregados" {...base} error={new Error('x')} onRetry={onRetry} />);
        expect(screen.getByText('dispatch.board.columnError')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.board.retry' }));
        expect(onRetry).toHaveBeenCalledWith('entregados');
        expect(screen.queryByText('dispatch.board.empty')).not.toBeInTheDocument();
    });

    it('marks only the selected card as open and forwards open/action callbacks', () => {
        const onOpen = vi.fn();
        const list = orders(2);
        render(<DispatchColumn column="por-preparar" {...base} orders={list} count={2} selectedId="o-1" onOpen={onOpen} />);
        const cards = screen.getAllByTestId('dispatch-card');
        expect(cards[0].classList.contains('border-primary')).toBe(false);
        expect(cards[1].classList.contains('border-primary')).toBe(true);
        fireEvent.click(screen.getByText('Cliente 0'));
        expect(onOpen).toHaveBeenCalledWith(list[0]);
    });
});
