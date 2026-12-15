import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

// recharts en el borde: expone los props de Line/XAxis para asertar solido vs punteado y etiquetas.
vi.mock('recharts', () => {
    const wrap = (name: string) => ({ children }: { children?: React.ReactNode }) => <div data-testid={name}>{children}</div>;
    return {
        ResponsiveContainer: wrap('responsive'),
        LineChart: ({ data, children }: { data: unknown[]; children?: React.ReactNode }) => (
            <div data-testid="line-chart" data-points={data.length}>{children}</div>
        ),
        Line: ({ dataKey, strokeDasharray, stroke }: { dataKey: string; strokeDasharray?: string; stroke?: string }) => (
            <div data-testid={`line-${dataKey}`} data-dash={strokeDasharray ?? ''} data-stroke={stroke ?? ''} />
        ),
        XAxis: ({ tickFormatter, interval, dataKey, ticks }: { tickFormatter: (v: string, i: number) => string; interval: number; dataKey: string; ticks: string[] }) => (
            <div
                data-testid="xaxis"
                data-key={dataKey}
                data-interval={interval}
                data-ticks={JSON.stringify(ticks)}
                data-first={tickFormatter(ticks[0], 0)}
                data-last={tickFormatter(ticks[ticks.length - 1], ticks.length - 1)}
                data-middle={tickFormatter(ticks[1], 1)}
            />
        ),
        YAxis: ({ tickFormatter }: { tickFormatter: (v: number) => string }) => <div data-testid="yaxis" data-tick={tickFormatter(1500)} />,
        CartesianGrid: () => null,
        Tooltip: () => null,
    };
});

import { SalesChart } from './SalesChart';

const DAY_MS = 24 * 60 * 60 * 1000;
/** `n` dias consecutivos que terminan el 2026-12-14 (el ultimo punto es "hoy"). */
const points = (n: number) => Array.from({ length: n }, (_, i) => ({
    label: `d${i}`,
    fullDate: new Date(Date.UTC(2026, 11, 14) - (n - 1 - i) * DAY_MS).toISOString().slice(0, 10),
    current: 10 * (i + 1),
    previous: 5 * (i + 1),
}));

const renderChart = (over: Partial<React.ComponentProps<typeof SalesChart>> = {}) =>
    render(<SalesChart points={points(7)} days={7} currentLabel="Esta semana" previousLabel="Semana anterior" {...over} />);

describe('SalesChart (lazy + SalesChartImpl)', () => {
    it('dibuja la serie actual SOLIDA y la anterior PUNTEADA ("6 4"), alineadas por dia', async () => {
        renderChart();
        expect(await screen.findByTestId('line-chart')).toHaveAttribute('data-points', '7');
        expect(screen.getByTestId('line-current')).toHaveAttribute('data-dash', '');
        expect(screen.getByTestId('line-previous')).toHaveAttribute('data-dash', '6 4');
    });

    it('usa tokens de color (variables CSS), no hex', async () => {
        renderChart();
        await screen.findByTestId('line-chart');
        expect(screen.getByTestId('line-current').getAttribute('data-stroke')).toMatch(/^var\(--color-/);
        expect(screen.getByTestId('line-previous').getAttribute('data-stroke')).toMatch(/^var\(--color-/);
    });

    it('leyenda con las etiquetas del periodo y "Valores en USD"', async () => {
        renderChart({ currentLabel: 'Esta semana', previousLabel: 'Semana anterior' });
        await screen.findByTestId('line-chart');
        expect(screen.getByText('Esta semana')).toBeInTheDocument();
        expect(screen.getByText('Semana anterior')).toBeInTheDocument();
        expect(screen.getByText('home.sales.chart.usd')).toBeInTheDocument();
    });

    it('eje X por fecha con Intl: usa un arreglo `ticks` explicito (interval 0) que empieza en el primer dia', async () => {
        renderChart({ days: 30, points: points(30) });
        await screen.findByTestId('line-chart');
        const x = screen.getByTestId('xaxis');
        expect(x).toHaveAttribute('data-key', 'fullDate');
        expect(x).toHaveAttribute('data-interval', '0');
        expect(JSON.parse(x.getAttribute('data-ticks') ?? '[]')[0]).toBe('2026-11-15');
        expect(x.getAttribute('data-first')).toMatch(/^15 nov\.?$/);
    });

    it.each([[7, 7], [30, 30], [90, 90]] as const)('S1: con %i dias el ultimo tick ("Hoy") SIEMPRE se dibuja', async (days, n) => {
        renderChart({ days, points: points(n) });
        await screen.findByTestId('line-chart');
        const x = screen.getByTestId('xaxis');
        const ticks: string[] = JSON.parse(x.getAttribute('data-ticks') ?? '[]');
        expect(ticks[ticks.length - 1]).toBe('2026-12-14');
        expect(x).toHaveAttribute('data-last', 'home.sales.chart.today');
        expect(x.getAttribute('data-middle')).not.toBe('home.sales.chart.today');
    });

    it('S2: el grafico es una imagen accesible con aria-label traducido', async () => {
        renderChart();
        await screen.findByTestId('line-chart');
        expect(screen.getByRole('img', { name: 'home.sales.chart.aria' })).toBeInTheDocument();
    });

    it('eje Y en dolares', async () => {
        renderChart();
        await screen.findByTestId('line-chart');
        expect(screen.getByTestId('yaxis').getAttribute('data-tick')).toMatch(/^\$/);
    });

    it('serie vacia: estado vacio y NO dibuja el grafico', async () => {
        renderChart({ points: [] });
        expect(await screen.findByText('home.sales.chart.empty')).toBeInTheDocument();
        expect(screen.queryByTestId('line-chart')).not.toBeInTheDocument();
    });
});
