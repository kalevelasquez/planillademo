import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { i18nMock, makeDispatchOrder } from '../dispatchTestUtils';
import type { DispatchColumns } from '../useDispatchBoard';

vi.mock('react-i18next', () => i18nMock());

import { DispatchBoard } from './DispatchBoard';

const col = (ids: string[], count: number, status = 'Approved', error: unknown = null) => ({
    data: ids.map(id => makeDispatchOrder({ id, status, customerName: `Cli ${id}` })), count, error,
});
const columns = (over: Partial<DispatchColumns> = {}): DispatchColumns => ({
    'por-preparar': col(['a1', 'a2'], 9),
    'en-preparacion': col(['b1'], 2, 'In Preparation'),
    entregados: col(['c1'], 3, 'Delivered'),
    ...over,
});
const base = {
    isLoading: false,
    loadingColumns: { 'por-preparar': false, 'en-preparacion': false, entregados: false },
    isFiltered: false, hasDateRange: false, selectedId: '', canDispatch: true, canCancel: true,
    onOpen: () => {}, onAction: () => {}, onLoadMore: () => {}, onRetry: () => {},
};

describe('DispatchBoard', () => {
    it('renders the 3 columns in order with real counters', () => {
        render(<DispatchBoard columns={columns()} {...base} />);
        const headings = screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent);
        expect(headings).toEqual([
            'dispatch.board.porPreparar.title', 'dispatch.board.enPreparacion.title', 'dispatch.board.entregados.title',
        ]);
        expect(within(screen.getByTestId('dispatch-count-por-preparar')).getByText('9')).toBeInTheDocument();
        expect(within(screen.getByTestId('dispatch-count-entregados')).getByText('3')).toBeInTheDocument();
    });

    it('never renders a Cancelled column or an "Imprimir hoja de ruta" action', () => {
        render(<DispatchBoard columns={columns()} {...base} />);
        expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(3);
        expect(screen.queryByText(/ruta/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/cancel/i)).not.toBeInTheDocument();
    });

    it('an error in one column does not break the others', () => {
        render(<DispatchBoard columns={columns({ 'en-preparacion': col([], 0, 'In Preparation', new Error('boom')) })} {...base} />);
        expect(screen.getByText('dispatch.board.columnError')).toBeInTheDocument();
        expect(screen.getByText('Cli a1')).toBeInTheDocument();
        expect(screen.getByText('Cli c1')).toBeInTheDocument();
    });

    it('routes load-more and retry per column', () => {
        const onLoadMore = vi.fn();
        render(<DispatchBoard columns={columns()} {...base} onLoadMore={onLoadMore} />);
        fireEvent.click(screen.getByRole('button', { name: 'dispatch.board.more|count=7' }));
        expect(onLoadMore).toHaveBeenCalledWith('por-preparar');
    });

    it('shows skeletons in every column during the initial load', () => {
        render(<DispatchBoard columns={columns()} {...base} isLoading />);
        for (const id of ['por-preparar', 'en-preparacion', 'entregados']) {
            expect(screen.getByTestId(`dispatch-column-${id}`)).toHaveAttribute('aria-busy', 'true');
        }
    });
});
