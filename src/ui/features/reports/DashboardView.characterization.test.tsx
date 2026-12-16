/**
 * CHARACTERIZATION TESTS of DashboardView (R6a). Batch 1 pinned the legacy view; Batch 3 rewrote the container,
 * so the DROPPED-BY-R6a describes (Top 5, manual Refrescar, N/D and invented +100%, browser-local day bounds)
 * were DELETED and the KEPT/RESHAPED ones are adapted to the new selectors (i18n keys, tabs, `Line`).
 *
 * Still pinned (KEPT/RESHAPED): KPIs render from services, roles normalized + deduped, delta with 1 decimal,
 * period selector Semana/Mes/90 re-queries `getSalesTrend(7/30/90)`, solid current vs dashed previous series,
 * empty chart state. New: greeting header, no Refrescar, removed content, no N/D / +100%.
 *
 * Services, authStore and `recharts` are mocked at the boundary; react-i18next returns keys.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from '../dispatch/dispatchTestUtils';

const profile = {
    id: 'user-1',
    tenant_id: 'tenant-1',
    full_name: 'Claudia Pérez',
    roles: ['Admin', ' ADMIN '],
    role: 'admin',
};

vi.mock('react-i18next', () => i18nMock());

vi.mock('../../../store/authStore', () => ({
    useAuthStore: () => ({ profile }),
}));

vi.mock('../../../services/permissionService', () => ({
    permissionService: { getMyPermissions: vi.fn() },
}));

vi.mock('../../../services/reportService', () => ({
    reportService: { getSalesTrend: vi.fn(), getTodaySales: vi.fn(), getHomeSellers: vi.fn() },
}));

vi.mock('../../../services/orderService', () => ({
    orderService: { getPendingSummary: vi.fn(), countByStatus: vi.fn(), countSalesOrders: vi.fn(), getRecentOrders: vi.fn() },
}));

vi.mock('../../../services/productService', () => ({
    productService: { getLowStockSummary: vi.fn(), getOldestLots: vi.fn() },
}));

// recharts mocked at the boundary: expose Line props to assert solid vs dashed.
vi.mock('recharts', () => {
    const passthrough = (name: string) => ({ children }: { children?: React.ReactNode }) => (
        <div data-testid={name}>{children}</div>
    );
    return {
        ResponsiveContainer: passthrough('responsive'),
        LineChart: ({ data, children }: { data: unknown[]; children?: React.ReactNode }) => (
            <div data-testid="line-chart" data-points={data.length}>{children}</div>
        ),
        Line: ({ dataKey, strokeDasharray }: { dataKey: string; strokeDasharray?: string }) => (
            <div data-testid={`line-${dataKey}`} data-dash={strokeDasharray ?? ''} />
        ),
        XAxis: () => null,
        YAxis: () => null,
        CartesianGrid: () => null,
        Tooltip: () => null,
    };
});

import { permissionService } from '../../../services/permissionService';
import { reportService } from '../../../services/reportService';
import { orderService } from '../../../services/orderService';
import { productService } from '../../../services/productService';
import { DashboardView } from './DashboardView';

const mockedPerms = vi.mocked(permissionService.getMyPermissions);
const mockedTrend = vi.mocked(reportService.getSalesTrend);
const mockedToday = vi.mocked(reportService.getTodaySales);
const mockedPending = vi.mocked(orderService.getPendingSummary);
const mockedByStatus = vi.mocked(orderService.countByStatus);
const mockedCount = vi.mocked(orderService.countSalesOrders);
const mockedLow = vi.mocked(productService.getLowStockSummary);

const perm = (resource: string, over: Record<string, boolean> = {}) => ({
    resource, can_view: true, can_create: false, can_edit: false, can_delete: false, can_approve: false, ...over,
});
const ADMIN_PERMS = [perm('pedidos', { can_approve: true }), perm('despacho'), perm('inventario')];

const trendPoints = [
    { label: 'Lun', fullDate: '2026-12-13', current: 100, previous: 50 },
    { label: 'Mar', fullDate: '2026-12-14', current: 50, previous: 50 },
];

const renderView = () => render(<MemoryRouter><DashboardView /></MemoryRouter>);

beforeEach(() => {
    vi.clearAllMocks();
    mockedPerms.mockResolvedValue(ADMIN_PERMS as never);
    mockedTrend.mockResolvedValue(trendPoints as never);
    mockedToday.mockResolvedValue({ total: 100, orders: 2 });
    vi.mocked(reportService.getHomeSellers).mockResolvedValue([]);
    mockedCount.mockResolvedValue(3);
    mockedPending.mockResolvedValue({ count: 0, oldest: null });
    mockedByStatus.mockResolvedValue(0);
    mockedLow.mockResolvedValue({ count: 0, names: [] });
    vi.mocked(orderService.getRecentOrders).mockResolvedValue([]);
    vi.mocked(productService.getOldestLots).mockResolvedValue([]);
});

afterEach(() => { vi.useRealTimers(); });

const card = (label: string) => screen.getByRole('group', { name: label });

describe('DashboardView characterization - KEPT/RESHAPED', () => {
    it('renders the sales KPIs from the services (Hoy, current/previous totals, orders)', async () => {
        renderView();

        await waitFor(() => expect(card('home.sales.period.7.current')).toHaveTextContent('$150,00'));
        expect(card('home.sales.today')).toHaveTextContent('$100,00');
        expect(card('home.sales.period.7.previous')).toHaveTextContent('$100,00');
        expect(card('home.sales.period.7.orders')).toHaveTextContent('3');
    });

    it('calls the services with tenant, user and normalized deduped lowercase roles', async () => {
        renderView();

        await waitFor(() => expect(mockedTrend).toHaveBeenCalledTimes(1));
        expect(mockedTrend.mock.calls[0]).toEqual(['tenant-1', 'user-1', ['admin'], 7]);
        expect(mockedPerms).toHaveBeenCalledWith('tenant-1', ['admin']);
        expect(mockedToday.mock.calls[0].slice(0, 3)).toEqual(['tenant-1', 'user-1', ['admin']]);
    });

    it('shows the delta with one decimal and sign when a previous period exists', async () => {
        mockedTrend.mockResolvedValue([
            { label: 'a', fullDate: '2026-12-13', current: 225, previous: 200 },
        ] as never);
        renderView();

        await waitFor(() => expect(card('home.sales.period.7.current')).toHaveTextContent('pct=+12,5%'));
    });

    it('defaults the selector to 7 days and re-queries getSalesTrend for 30 and 90 and back', async () => {
        renderView();

        await waitFor(() => expect(mockedTrend).toHaveBeenCalledTimes(1));
        expect(mockedTrend.mock.calls[0]).toEqual(['tenant-1', 'user-1', ['admin'], 7]);

        fireEvent.click(await screen.findByRole('tab', { name: 'home.sales.period.30.tab' }));
        await waitFor(() => expect(mockedTrend).toHaveBeenLastCalledWith('tenant-1', 'user-1', ['admin'], 30));
        await waitFor(() => expect(card('home.sales.period.30.current')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('tab', { name: 'home.sales.period.90.tab' }));
        await waitFor(() => expect(mockedTrend).toHaveBeenLastCalledWith('tenant-1', 'user-1', ['admin'], 90));
        await waitFor(() => expect(card('home.sales.period.90.current')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('tab', { name: 'home.sales.period.7.tab' }));
        await waitFor(() => expect(mockedTrend).toHaveBeenLastCalledWith('tenant-1', 'user-1', ['admin'], 7));
    });

    it('draws previous period dashed and current period solid (lazy chart)', async () => {
        renderView();

        expect(await screen.findByTestId('line-chart')).toHaveAttribute('data-points', '2');
        expect(screen.getByTestId('line-previous')).toHaveAttribute('data-dash', '6 4');
        expect(screen.getByTestId('line-current')).toHaveAttribute('data-dash', '');
        expect(screen.getByText('home.sales.chart.usd')).toBeInTheDocument();
    });

    it('shows the empty chart state when the trend has no points', async () => {
        mockedTrend.mockResolvedValue([] as never);
        renderView();

        expect(await screen.findByText('home.sales.chart.empty')).toBeInTheDocument();
        expect(screen.queryByTestId('line-chart')).not.toBeInTheDocument();
    });
});

describe('DashboardView - R6a header, content removed and refresh', () => {
    it('shows the greeting with the first name and the SV date, with no manual refresh button', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-14T15:00:00Z'));
        renderView();

        expect(await screen.findByText('home.greeting.morning|name=Claudia')).toBeInTheDocument();
        expect(screen.getByText('Lunes 14 de diciembre de 2026')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Refrescar/i })).not.toBeInTheDocument();
        expect(screen.getByText('home.autoRefresh')).toBeInTheDocument();
    });

    it('does not render the legacy content (Top 5, Pedidos Pendientes KPI, N/D, invented +100%)', async () => {
        mockedTrend.mockResolvedValue([{ label: 'a', fullDate: '2026-12-14', current: 80, previous: 0 }] as never);
        renderView();

        await waitFor(() => expect(card('home.sales.period.7.current')).toHaveTextContent('$80,00'));
        expect(card('home.sales.period.7.current')).toHaveTextContent('home.sales.period.7.noPrevious');
        const text = document.body.textContent ?? '';
        expect(text).not.toMatch(/Top 5|Pedidos Pendientes|Refrescar/);
        expect(text).not.toMatch(/N\/D|\+100/);
    });

    it('with no previous period and no sales shows "Sin ventas" instead of N/D', async () => {
        mockedTrend.mockResolvedValue([{ label: 'a', fullDate: '2026-12-14', current: 0, previous: 0 }] as never);
        renderView();

        await waitFor(() => expect(within(card('home.sales.period.7.current')).getByTestId('stat-hint')).toHaveTextContent('home.sales.noSales'));
        expect(document.body.textContent).not.toMatch(/N\/D/);
    });
});

describe('DashboardView - period switch never shows mismatched labels and values (D6)', () => {
    it('keeps the new labels hidden (skeleton) until the new period data arrives', async () => {
        renderView();
        await waitFor(() => expect(card('home.sales.period.7.current')).toHaveTextContent('$150,00'));

        let release!: (v: typeof trendPoints) => void;
        mockedTrend.mockReturnValueOnce(new Promise(res => { release = res; }) as never);
        mockedCount.mockResolvedValue(9);
        fireEvent.click(screen.getByRole('tab', { name: 'home.sales.period.30.tab' }));

        await waitFor(() => expect(mockedTrend).toHaveBeenLastCalledWith('tenant-1', 'user-1', ['admin'], 30));
        expect(screen.queryByRole('group', { name: 'home.sales.period.30.current' })).not.toBeInTheDocument();
        expect(screen.queryByRole('group', { name: 'home.sales.period.7.current' })).not.toBeInTheDocument();
        expect(screen.queryByText(/\$150,00/)).not.toBeInTheDocument();

        release([{ label: 'a', fullDate: '2026-12-14', current: 900, previous: 450 }]);
        await waitFor(() => expect(card('home.sales.period.30.current')).toHaveTextContent('$900,00'));
    });
});

describe('DashboardView - role gating of the Batch 3 blocks', () => {
    it('despachador (only despacho): shows Por preparar and makes no sales/order/inventory queries', async () => {
        mockedPerms.mockResolvedValue([perm('despacho')] as never);
        mockedByStatus.mockResolvedValue(4);
        renderView();

        await waitFor(() => expect(screen.getByRole('link', { name: /home\.attention\.approved\.label/ })).toHaveTextContent('4'));
        expect(mockedTrend).not.toHaveBeenCalled();
        expect(mockedToday).not.toHaveBeenCalled();
        expect(mockedCount).not.toHaveBeenCalled();
        expect(mockedPending).not.toHaveBeenCalled();
        expect(mockedLow).not.toHaveBeenCalled();
        expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    });

    it('seller (pedidos.can_view without approve): sales visible, Por aprobar not queried', async () => {
        mockedPerms.mockResolvedValue([perm('pedidos')] as never);
        renderView();

        await waitFor(() => expect(card('home.sales.period.7.current')).toBeInTheDocument());
        expect(mockedPending).not.toHaveBeenCalled();
        expect(screen.queryByText('home.attention.title')).not.toBeInTheDocument();
    });
});

describe('DashboardView - attention block wiring', () => {
    it('renders the attention cards from the services and "Todo al dia" when all are zero', async () => {
        mockedPending.mockResolvedValue({ count: 1, oldest: { id: 'o1', created_at: '2026-12-01T12:00:00Z', origin: 'web', channel: 'tienda' } });
        mockedByStatus.mockResolvedValue(9);
        mockedLow.mockResolvedValue({ count: 2, names: ['Aguacate', 'Mango'] });
        const { unmount } = renderView();
        expect(await screen.findByRole('link', { name: /home\.attention\.pending\.label/ })).toHaveAttribute('href', '/pedidos?tab=por-aprobar');
        expect(screen.getByRole('link', { name: /home\.attention\.approved\.label/ })).toHaveAttribute('href', '/despacho');
        expect(screen.getByRole('link', { name: /home\.attention\.lowStock\.label/ })).toHaveAttribute('href', '/inventario');
        unmount();

        mockedPending.mockResolvedValue({ count: 0, oldest: null });
        mockedByStatus.mockResolvedValue(0);
        mockedLow.mockResolvedValue({ count: 0, names: [] });
        renderView();
        expect(await screen.findByText('home.attention.allClear.title')).toBeInTheDocument();
    });
});
