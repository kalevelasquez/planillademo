import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { SellersPanel } from './SellersPanel';
import type { HomeSellersData } from './useHomeSellers';
import type { HomeQueryResult } from './useHomeQuery';
import type { SalesPeriod } from './useSalesPanel';

const seller = (id: string, name: string, orders: number, total: number) => ({
    seller_id: id, seller_name: name, orders_count: orders, total_sales: total, avg_ticket: orders ? total / orders : 0,
});
const makeData = (rows = [seller('a', 'Ana Gomez', 3, 300), seller('b', 'Beto', 1, 150), seller('c', 'Carla Ruiz', 0, 0)], days: SalesPeriod = 7): HomeSellersData => ({ days, rows });
const state = (data: HomeSellersData | null, over: Partial<HomeQueryResult<HomeSellersData>> = {}): HomeQueryResult<HomeSellersData> => ({
    data, error: null, isLoading: data === null, updatedAt: null, retry: vi.fn(), ...over,
});
const renderPanel = (s: HomeQueryResult<HomeSellersData>, days: SalesPeriod = 7) => render(<SellersPanel days={days} state={s} />);

describe('SellersPanel', () => {
    it('titulo y subtitulo "Mismo criterio que Ventas"', () => {
        renderPanel(state(makeData()));
        const region = screen.getByRole('region', { name: 'home.sellers.title' });
        expect(within(region).getByText('home.sellers.subtitle')).toBeInTheDocument();
    });

    it('filas en el orden recibido, con nombre, "N pedidos", USD con 2 decimales e iniciales', () => {
        renderPanel(state(makeData()));
        const rows = screen.getAllByTestId('seller-row');
        expect(rows).toHaveLength(3);
        expect(rows[0]).toHaveTextContent('Ana Gomez');
        expect(rows[0]).toHaveTextContent('home.sellers.orders|count=3');
        expect(rows[0]).toHaveTextContent('$300,00');
        expect(rows[0]).toHaveTextContent('AG');
        expect(rows[1]).toHaveTextContent('Beto');
        expect(rows[1]).toHaveTextContent('$150,00');
        expect(rows[2]).toHaveTextContent('Carla Ruiz');
        expect(rows[2]).toHaveTextContent('$0,00');
        expect(rows[2]).toHaveTextContent('home.sellers.orders|count=0');
    });

    it('barras proporcionales al mayor: 100%, 50%, 0%', () => {
        renderPanel(state(makeData()));
        const bars = screen.getAllByTestId('seller-bar');
        expect(bars.map(b => (b as HTMLElement).style.width)).toEqual(['100%', '50%', '0%']);
    });

    it('lista vacia: mensaje y ninguna barra', () => {
        renderPanel(state(makeData([])));
        expect(screen.getByText('home.sellers.empty')).toBeInTheDocument();
        expect(screen.queryByTestId('seller-bar')).not.toBeInTheDocument();
        expect(screen.queryByTestId('seller-row')).not.toBeInTheDocument();
    });

    it('primera carga: Skeleton', () => {
        renderPanel(state(null));
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
    });

    it('error sin datos: banner + Reintentar llama retry', () => {
        const retry = vi.fn();
        renderPanel(state(null, { error: new Error('x'), isLoading: false, retry }));
        fireEvent.click(screen.getByRole('button', { name: 'home.error.retry' }));
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it('datos de OTRO periodo: Skeleton y no se muestran sus valores', () => {
        renderPanel(state(makeData(undefined, 7)), 30);
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
        expect(screen.queryByTestId('seller-row')).not.toBeInTheDocument();
        expect(screen.queryByText(/Ana Gomez/)).not.toBeInTheDocument();
    });

    it('refetch fallido con datos del periodo: conserva filas y avisa', () => {
        renderPanel(state(makeData(), { error: new Error('x') }));
        expect(screen.getAllByTestId('seller-row')).toHaveLength(3);
        expect(screen.getByRole('status')).toHaveTextContent('home.error.stale');
    });
});
