/**
 * "Actualizado a la h:mm a. m./p. m." = hora (SV) del ultimo refresh EXITOSO entre los bloques, no el tick del reloj (D5).
 * Timers falsos solo para Date/setInterval (el resto real) y chart mockeado (sin import dinamico).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from '../dispatch/dispatchTestUtils';

const profile = { id: 'user-1', tenant_id: 'tenant-1', full_name: 'Claudia Pérez', roles: ['admin'], role: 'admin' };

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../store/authStore', () => ({ useAuthStore: () => ({ profile }) }));
vi.mock('../../../services/permissionService', () => ({ permissionService: { getMyPermissions: vi.fn() } }));
vi.mock('../../../services/reportService', () => ({ reportService: { getSalesTrend: vi.fn(), getTodaySales: vi.fn(), getHomeSellers: vi.fn() } }));
vi.mock('../../../services/orderService', () => ({
    orderService: { getPendingSummary: vi.fn(), countByStatus: vi.fn(), countSalesOrders: vi.fn(), getRecentOrders: vi.fn() },
}));
vi.mock('../../../services/productService', () => ({ productService: { getLowStockSummary: vi.fn(), getOldestLots: vi.fn() } }));
vi.mock('./home/SalesChart', () => ({ SalesChart: () => <div data-testid="sales-chart" /> }));

import { permissionService } from '../../../services/permissionService';
import { reportService } from '../../../services/reportService';
import { orderService } from '../../../services/orderService';
import { productService } from '../../../services/productService';
import { DashboardView } from './DashboardView';

const perm = (resource: string, over: Record<string, boolean> = {}) => ({
    resource, can_view: true, can_create: false, can_edit: false, can_delete: false, can_approve: false, ...over,
});

const attentionFns = () => [
    vi.mocked(orderService.getPendingSummary), vi.mocked(orderService.countByStatus), vi.mocked(productService.getLowStockSummary),
];
const salesFns = () => [
    vi.mocked(reportService.getSalesTrend), vi.mocked(reportService.getTodaySales), vi.mocked(orderService.countSalesOrders),
    vi.mocked(productService.getOldestLots), vi.mocked(orderService.getRecentOrders), // Vender primero / Ultimos pedidos
    vi.mocked(reportService.getHomeSellers),
];

const succeed = () => {
    vi.mocked(reportService.getSalesTrend).mockResolvedValue([{ label: 'a', fullDate: '2026-12-14', current: 100, previous: 50 }] as never);
    vi.mocked(reportService.getTodaySales).mockResolvedValue({ total: 100, orders: 2 });
    vi.mocked(reportService.getHomeSellers).mockResolvedValue([]);
    vi.mocked(orderService.countSalesOrders).mockResolvedValue(3);
    vi.mocked(orderService.getPendingSummary).mockResolvedValue({ count: 0, oldest: null });
    vi.mocked(orderService.countByStatus).mockResolvedValue(2);
    vi.mocked(productService.getLowStockSummary).mockResolvedValue({ count: 0, names: [] });
    vi.mocked(productService.getOldestLots).mockResolvedValue([]);
    vi.mocked(orderService.getRecentOrders).mockResolvedValue([]);
};
const fail = (fns: Array<ReturnType<typeof vi.fn>>) => fns.forEach(f => f.mockRejectedValue(new Error('down')));

const flush = async () => {
    for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); });
};
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(); };

beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-12-14T15:00:00Z')); // 09:00 SV
    vi.mocked(permissionService.getMyPermissions).mockResolvedValue([perm('pedidos', { can_approve: true }), perm('despacho'), perm('inventario')] as never);
    succeed();
});
afterEach(() => { vi.useRealTimers(); });

const mount = async () => {
    render(<MemoryRouter><DashboardView /></MemoryRouter>);
    await flush();
};

describe('DashboardView - "Actualizado a la h:mm a. m./p. m." (ultimo refresh exitoso)', () => {
    it('tras la primera carga muestra la hora SV del exito (9:00)', async () => {
        await mount();
        expect(screen.getByText('home.updated|count=9,time=9:00 a. m.')).toBeInTheDocument();
    });

    it('un tick de 60 s con todo exitoso avanza la hora (9:01)', async () => {
        await mount();
        await advance(60_000);
        expect(screen.getByText('home.updated|count=9,time=9:01 a. m.')).toBeInTheDocument();
    });

    it('un tick en el que TODOS los bloques fallan NO avanza la hora (aunque el reloj siga)', async () => {
        await mount();
        fail([...attentionFns(), ...salesFns()]);
        await advance(60_000);
        expect(screen.getByText('home.updated|count=9,time=9:00 a. m.')).toBeInTheDocument();
        expect(screen.getByRole('group', { name: 'home.sales.period.7.current' })).toHaveTextContent('$100,00'); // datos previos visibles
    });

    it('Ventas por vendedor cuenta para la hora: si solo ese bloque refresca bien, avanza (9:01)', async () => {
        await mount();
        fail([...attentionFns(), ...salesFns()]);
        vi.mocked(reportService.getHomeSellers).mockResolvedValue([]);
        await advance(60_000);
        expect(screen.getByText('home.updated|count=9,time=9:01 a. m.')).toBeInTheDocument();
    });

    it('si falla un bloque pero otro refresca bien, avanza al exito mas reciente', async () => {
        await mount();
        fail(attentionFns());
        await advance(60_000);
        expect(screen.getByText('home.updated|count=9,time=9:01 a. m.')).toBeInTheDocument();

        succeed();
        fail(salesFns());
        await advance(60_000);
        expect(screen.getByText('home.updated|count=9,time=9:02 a. m.')).toBeInTheDocument();
    });
});
