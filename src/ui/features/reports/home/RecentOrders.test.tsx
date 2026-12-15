import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../components/StatusBadge', () => ({ StatusBadge: ({ status }: { status: string }) => <span data-testid="status-badge">{status}</span> }));

import { RecentOrders } from './RecentOrders';
import type { RecentOrderRow } from '../../../../services/orderService';
import type { HomeQueryResult } from './useHomeQuery';

const order = (over: Partial<RecentOrderRow> = {}): RecentOrderRow => ({
    id: 'o1', order_number: 'PED-20261214-0001', created_at: '2026-12-14T15:00:00Z', status: 'Approved', total_amount: 150, customer_name: 'Alexis', ...over,
});

const state = (data: RecentOrderRow[] | null, over: Partial<HomeQueryResult<RecentOrderRow[]>> = {}): HomeQueryResult<RecentOrderRow[]> => ({
    data, error: null, isLoading: data === null, updatedAt: null, retry: vi.fn(), ...over,
});

const Where = () => <div data-testid="where">{useLocation().pathname + useLocation().search}</div>;
const renderOrders = (s: HomeQueryResult<RecentOrderRow[]>) => render(
    <MemoryRouter initialEntries={['/inicio']}>
        <Routes>
            <Route path="/inicio" element={<RecentOrders state={s} />} />
            <Route path="*" element={<Where />} />
        </Routes>
    </MemoryRouter>,
);

describe('RecentOrders', () => {
    it('cada fila: cliente, numero, fecha corta SV, StatusBadge y total', () => {
        renderOrders(state([order(), order({ id: 'o2', order_number: 'PED-2', status: 'Cancelled', customer_name: 'Bea', total_amount: 40 })]));
        const rows = screen.getAllByTestId('recent-order-row');
        expect(rows).toHaveLength(2);
        expect(rows[0]).toHaveTextContent('Alexis');
        expect(rows[0]).toHaveTextContent('PED-20261214-0001');
        expect(rows[0]).toHaveTextContent('14 dic');
        expect(rows[0]).toHaveTextContent('$150,00');
        expect(screen.getAllByTestId('status-badge').map(b => b.textContent)).toEqual(['Approved', 'Cancelled']);
    });

    it('la fecha usa el dia SV, no el UTC (02:00Z del 15 = 14 dic SV)', () => {
        renderOrders(state([order({ created_at: '2026-12-15T02:00:00Z' })]));
        expect(screen.getByTestId('recent-order-row')).toHaveTextContent('14 dic');
    });

    it('click en una fila abre /pedidos/:id', () => {
        renderOrders(state([order({ id: 'abc' })]));
        fireEvent.click(screen.getByRole('link', { name: /Alexis/ }));
        expect(screen.getByTestId('where')).toHaveTextContent('/pedidos/abc');
    });

    it('"Ver todos" va a /pedidos?tab=todos', () => {
        renderOrders(state([order()]));
        fireEvent.click(screen.getByRole('link', { name: 'home.recent.viewAll' }));
        expect(screen.getByTestId('where')).toHaveTextContent('/pedidos?tab=todos');
    });

    it('sin cliente: guion', () => {
        renderOrders(state([order({ customer_name: null })]));
        expect(screen.getByTestId('recent-order-row')).toHaveTextContent('—');
    });

    it('vacio: mensaje', () => {
        renderOrders(state([]));
        expect(screen.getByText('home.recent.empty')).toBeInTheDocument();
    });

    it('cargando: Skeleton; error: Reintentar', () => {
        const { unmount } = renderOrders(state(null));
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
        unmount();
        const retry = vi.fn();
        renderOrders(state(null, { error: new Error('down'), isLoading: false, retry }));
        fireEvent.click(screen.getByRole('button', { name: 'home.error.retry' }));
        expect(retry).toHaveBeenCalled();
    });
});
