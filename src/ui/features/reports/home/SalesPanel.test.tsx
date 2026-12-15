import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());
vi.mock('./SalesChart', () => ({
    SalesChart: (p: { points: unknown[]; currentLabel: string; previousLabel: string }) => (
        <div data-testid="sales-chart" data-points={p.points.length} data-current={p.currentLabel} data-previous={p.previousLabel} />
    ),
}));

import { SalesPanel } from './SalesPanel';
import type { SalesPanelData, SalesPeriod } from './useSalesPanel';
import type { HomeQueryResult } from './useHomeQuery';
import type { PeriodDelta } from './periodSummary';

const makeData = (over: { days?: SalesPeriod; current?: number; previous?: number; delta?: PeriodDelta } = {}): SalesPanelData => ({
    days: over.days ?? 7,
    points: [{ label: 'a', fullDate: '2026-12-13', current: 100, previous: 50 }, { label: 'b', fullDate: '2026-12-14', current: 50, previous: 50 }],
    summary: {
        current: over.current ?? 150,
        previous: over.previous ?? 100,
        delta: over.delta ?? { kind: 'pct', value: 50 },
    },
    today: { total: 100, orders: 2 },
    currentOrders: 5,
    previousOrders: 4,
});

const state = (data: SalesPanelData | null, over: Partial<HomeQueryResult<SalesPanelData>> = {}): HomeQueryResult<SalesPanelData> => ({
    data, error: null, isLoading: data === null, updatedAt: null, retry: vi.fn(), ...over,
});

const renderPanel = (s: HomeQueryResult<SalesPanelData>, days: SalesPeriod = 7, onDaysChange = vi.fn()) =>
    render(<SalesPanel days={days} onDaysChange={onDaysChange} state={s} />);

const card = (label: string) => screen.getByRole('group', { name: label });

describe('SalesPanel', () => {
    it('semana: 4 tarjetas con etiquetas dinamicas y valores en USD con 2 decimales', () => {
        renderPanel(state(makeData()));
        expect(card('home.sales.today')).toHaveTextContent('$100,00');
        expect(card('home.sales.today')).toHaveTextContent('home.sales.ordersCount|count=2');
        expect(card('home.sales.period.7.current')).toHaveTextContent('$150,00');
        expect(card('home.sales.period.7.previous')).toHaveTextContent('$100,00');
        expect(card('home.sales.period.7.previous')).toHaveTextContent('home.sales.ordersCount|count=4');
        expect(card('home.sales.period.7.orders')).toHaveTextContent('5');
        expect(card('home.sales.period.7.orders')).toHaveTextContent('home.sales.ordersPrevious|n=4');
    });

    it('crecimiento: "+50% vs. ..." en tono positivo', () => {
        renderPanel(state(makeData()));
        const hint = within(card('home.sales.period.7.current')).getByTestId('stat-hint');
        expect(hint).toHaveTextContent('home.sales.period.7.delta|pct=+50%');
        expect(hint.className).toContain('text-success');
    });

    it('caida: "-100% vs. ..." en tono negativo, valor $0,00', () => {
        renderPanel(state(makeData({ current: 0, previous: 400, delta: { kind: 'pct', value: -100 } })));
        const c = card('home.sales.period.7.current');
        expect(c).toHaveTextContent('$0,00');
        const hint = within(c).getByTestId('stat-hint');
        expect(hint).toHaveTextContent('home.sales.period.7.delta|pct=-100%');
        expect(hint.className).toContain('text-status-alert-fg');
    });

    it('decimal de 1 digito en el delta (12.5%)', () => {
        renderPanel(state(makeData({ delta: { kind: 'pct', value: 12.5 } })));
        expect(within(card('home.sales.period.7.current')).getByTestId('stat-hint')).toHaveTextContent('pct=+12,5%');
    });

    it('delta 0% neutral, sin signo', () => {
        renderPanel(state(makeData({ current: 100, previous: 100, delta: { kind: 'pct', value: 0 } })));
        const hint = within(card('home.sales.period.7.current')).getByTestId('stat-hint');
        expect(hint).toHaveTextContent('pct=0%');
        expect(hint.className).toContain('text-text-secondary');
    });

    it('periodo previo en cero: "Sin ventas la semana anterior" y jamas N/D ni +100%', () => {
        renderPanel(state(makeData({ current: 80, previous: 0, delta: { kind: 'no-previous' } })));
        const hint = within(card('home.sales.period.7.current')).getByTestId('stat-hint');
        expect(hint).toHaveTextContent('home.sales.period.7.noPrevious');
        expect(hint.className).toContain('text-text-secondary');
        expect(document.body.textContent).not.toMatch(/N\/D|\+100/);
    });

    it('ambos periodos en cero: texto neutro "Sin ventas"', () => {
        renderPanel(state(makeData({ current: 0, previous: 0, delta: { kind: 'no-sales' } })));
        expect(within(card('home.sales.period.7.current')).getByTestId('stat-hint')).toHaveTextContent('home.sales.noSales');
        expect(document.body.textContent).not.toMatch(/N\/D|\+100|%/);
    });

    it('selector Semana/Mes/90 dias: pestana activa y onDaysChange con 7/30/90', () => {
        const onChange = vi.fn();
        renderPanel(state(makeData()), 7, onChange);
        const tabs = screen.getAllByRole('tab');
        expect(tabs.map(t => t.textContent)).toEqual(['home.sales.period.7.tab', 'home.sales.period.30.tab', 'home.sales.period.90.tab']);
        expect(screen.getByRole('tab', { name: 'home.sales.period.7.tab' })).toHaveAttribute('aria-selected', 'true');
        fireEvent.click(screen.getByRole('tab', { name: 'home.sales.period.30.tab' }));
        expect(onChange).toHaveBeenLastCalledWith(30);
        fireEvent.click(screen.getByRole('tab', { name: 'home.sales.period.90.tab' }));
        expect(onChange).toHaveBeenLastCalledWith(90);
    });

    it('Mes cargado: etiquetas de 30 dias', () => {
        renderPanel(state(makeData({ days: 30 })), 30);
        expect(card('home.sales.period.30.current')).toHaveTextContent('$150,00');
        expect(card('home.sales.period.30.previous')).toBeInTheDocument();
        expect(card('home.sales.period.30.orders')).toBeInTheDocument();
        expect(screen.queryByRole('group', { name: 'home.sales.period.7.current' })).not.toBeInTheDocument();
    });

    it('D6: al cambiar de periodo con datos del anterior NO mezcla etiquetas nuevas con valores viejos (skeleton)', () => {
        renderPanel(state(makeData({ days: 7, current: 150 }), { isLoading: false }), 30);
        expect(screen.queryByText(/\$150,00/)).not.toBeInTheDocument();
        expect(screen.queryByRole('group', { name: 'home.sales.period.30.current' })).not.toBeInTheDocument();
        expect(screen.queryByRole('group', { name: 'home.sales.period.7.current' })).not.toBeInTheDocument();
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
        expect(screen.queryByTestId('sales-chart')).not.toBeInTheDocument();
        // el selector sigue disponible y refleja el periodo pedido
        expect(screen.getByRole('tab', { name: 'home.sales.period.30.tab' })).toHaveAttribute('aria-selected', 'true');
    });

    it('D6: cuando llegan los datos del periodo nuevo se muestran con sus etiquetas', () => {
        const { rerender } = renderPanel(state(makeData({ days: 7 })), 30);
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
        rerender(<SalesPanel days={30} onDaysChange={vi.fn()} state={state(makeData({ days: 30, current: 900 }))} />);
        expect(card('home.sales.period.30.current')).toHaveTextContent('$900,00');
        expect(screen.queryByTestId('home-skeleton')).not.toBeInTheDocument();
    });

    it('D6: si falla el fetch del periodo nuevo muestra error + reintentar, no los valores del viejo', () => {
        const retry = vi.fn();
        renderPanel(state(makeData({ days: 7 }), { error: new Error('x'), retry }), 30);
        expect(screen.getByText('home.error.title')).toBeInTheDocument();
        expect(screen.queryByText(/\$150,00/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'home.error.retry' }));
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it('refetch fallido del MISMO periodo conserva los datos visibles', () => {
        renderPanel(state(makeData({ days: 7 }), { error: new Error('x') }), 7);
        expect(card('home.sales.period.7.current')).toHaveTextContent('$150,00');
        expect(screen.queryByText('home.error.title')).not.toBeInTheDocument();
        expect(screen.getByText('home.error.stale')).toBeInTheDocument();
    });

    it('W2: cambio de periodo en curso y sin error (ya limpiado) muestra Skeleton, no el error viejo ni aviso', () => {
        renderPanel(state(makeData({ days: 7 }), { error: null }), 30);
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
        expect(screen.queryByText('home.error.title')).not.toBeInTheDocument();
        expect(screen.queryByText('home.error.stale')).not.toBeInTheDocument();
    });

    it('primera carga: skeleton y selector', () => {
        renderPanel(state(null));
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
        expect(screen.getAllByRole('tab')).toHaveLength(3);
    });

    it('pasa la serie y las etiquetas del periodo al grafico', () => {
        renderPanel(state(makeData()));
        const chart = screen.getByTestId('sales-chart');
        expect(chart).toHaveAttribute('data-points', '2');
        expect(chart).toHaveAttribute('data-current', 'home.sales.period.7.current');
        expect(chart).toHaveAttribute('data-previous', 'home.sales.period.7.previous');
    });
});
