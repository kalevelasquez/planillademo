/**
 * Inicio completo: matriz de roles (admin, vendedor, despachador, inventario, ninguno), orden/estructura de la
 * grilla (desktop PDF y movil apilado), aislamiento de carga/error/reintento por bloque.
 * Servicios y authStore mockeados en el borde; el grafico (lazy) tambien.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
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
const ADMIN = [perm('pedidos', { can_approve: true }), perm('despacho'), perm('inventario')];

const lot = { id: 'l1', name: 'Aguacate Hass', caliber: null, quality: null, image_url: null, available_quantity: 10, entry_date: '2026-11-01' };
const recent = { id: 'o1', order_number: 'PED-20261214-0001', created_at: '2026-12-14T15:00:00Z', status: 'Approved', total_amount: 150, customer_name: 'Alexis' };

const SELLERS = [
    { seller_id: 's1', seller_name: 'Marta Vendedora', orders_count: 3, total_sales: 300, avg_ticket: 100 },
    { seller_id: 's2', seller_name: 'Pedro Ventas', orders_count: 1, total_sales: 150, avg_ticket: 150 },
];

const allServices = () => [
    reportService.getSalesTrend, reportService.getTodaySales, reportService.getHomeSellers, orderService.countSalesOrders, orderService.getPendingSummary,
    orderService.countByStatus, orderService.getRecentOrders, productService.getLowStockSummary, productService.getOldestLots,
].map(f => vi.mocked(f));

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(permissionService.getMyPermissions).mockResolvedValue(ADMIN as never);
    vi.mocked(reportService.getSalesTrend).mockResolvedValue([{ label: 'a', fullDate: '2026-12-14', current: 100, previous: 50 }] as never);
    vi.mocked(reportService.getTodaySales).mockResolvedValue({ total: 100, orders: 2 });
    vi.mocked(reportService.getHomeSellers).mockResolvedValue(SELLERS);
    vi.mocked(orderService.countSalesOrders).mockResolvedValue(3);
    vi.mocked(orderService.getPendingSummary).mockResolvedValue({ count: 1, oldest: { id: 'o1', created_at: '2026-12-14T15:00:00Z', origin: 'web', channel: 'tienda' } } as never);
    vi.mocked(orderService.countByStatus).mockResolvedValue(2);
    vi.mocked(orderService.getRecentOrders).mockResolvedValue([recent]);
    vi.mocked(productService.getLowStockSummary).mockResolvedValue({ count: 1, names: ['Mango'] });
    vi.mocked(productService.getOldestLots).mockResolvedValue([lot]);
});

const renderView = () => render(<MemoryRouter><DashboardView /></MemoryRouter>);
const section = (title: string) => screen.getByRole('region', { name: title });
const queryCalls = () => allServices().reduce((n, f) => n + f.mock.calls.length, 0);

describe('DashboardView - admin: todos los bloques y orden', () => {
    it('muestra Requiere atencion, Ventas, Vender primero, Ultimos pedidos y Ventas por vendedor en ese orden (movil apilado)', async () => {
        renderView();
        await waitFor(() => expect(screen.getByTestId('sell-first-row')).toBeInTheDocument());
        await screen.findByTestId('recent-order-row');
        await screen.findAllByTestId('seller-row');

        const titles = ['home.attention.title', 'home.sales.title', 'home.sellFirst.title', 'home.recent.title', 'home.sellers.title'];
        const nodes = titles.map(section);
        for (let i = 0; i < nodes.length - 1; i++) {
            expect(nodes[i].compareDocumentPosition(nodes[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
    });

    it('grilla: una columna en movil y la del PDF en desktop; Vender primero junto a Ventas; Ultimos pedidos 2/3 y Ventas por vendedor 1/3 debajo', async () => {
        renderView();
        await screen.findByTestId('recent-order-row');
        const grid = screen.getByTestId('home-grid');
        expect(grid.className).toMatch(/grid-cols-1/);
        expect(grid.className).toMatch(/lg:grid-cols-3/);
        expect(section('home.sales.title').className).toMatch(/lg:col-span-2/);
        expect(section('home.sellFirst.title').className).toMatch(/lg:col-span-1/);
        expect(section('home.recent.title').className).toMatch(/lg:col-span-2/);
        expect(section('home.sellers.title').className).toMatch(/lg:col-span-1/);
    });

    it('Ventas por vendedor trae sus filas con la ventana SV del periodo y sigue al selector (Mes -> 30 dias)', async () => {
        renderView();
        expect(await screen.findByText('Marta Vendedora')).toBeInTheDocument();
        expect(reportService.getHomeSellers).toHaveBeenCalledWith('tenant-1', expect.objectContaining({ start: expect.any(String), end: expect.any(String) }));
        const first = vi.mocked(reportService.getHomeSellers).mock.calls[0][1];

        vi.mocked(reportService.getHomeSellers).mockResolvedValue([{ seller_id: 's3', seller_name: 'Solo Mes', orders_count: 9, total_sales: 900, avg_ticket: 100 }]);
        fireEvent.click(screen.getByRole('tab', { name: 'home.sales.period.30.tab' }));
        expect(await screen.findByText('Solo Mes')).toBeInTheDocument();
        const calls = vi.mocked(reportService.getHomeSellers).mock.calls;
        const last = calls[calls.length - 1][1];
        expect(new Date(last.end).getTime() - new Date(last.start).getTime()).toBeGreaterThan(new Date(first.end).getTime() - new Date(first.start).getTime());
        expect(screen.queryByText('Marta Vendedora')).not.toBeInTheDocument();
    });

    it('Ventas por vendedor falla: solo ese bloque en error; reintentar recupera', async () => {
        vi.mocked(reportService.getHomeSellers).mockRejectedValueOnce(new Error('down'));
        renderView();
        const sellers = await screen.findByRole('region', { name: 'home.sellers.title' });
        const retry = await within(sellers).findByRole('button', { name: 'home.error.retry' });
        expect(await screen.findByText('Alexis')).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'home.error.retry' })).toHaveLength(1);
        fireEvent.click(retry);
        expect(await screen.findByText('Marta Vendedora')).toBeInTheDocument();
    });

    it('Vender primero y Ultimos pedidos traen sus datos', async () => {
        renderView();
        expect(await screen.findByText('Aguacate Hass')).toBeInTheDocument();
        expect(await screen.findByText('Alexis')).toBeInTheDocument();
        expect(productService.getOldestLots).toHaveBeenCalledWith(4);
        expect(orderService.getRecentOrders).toHaveBeenCalledWith('tenant-1', 5);
    });
});

describe('DashboardView - matriz de roles (los bloques ocultos no consultan)', () => {
    it('despachador (solo despacho): Por preparar; nada mas se consulta ni se monta', async () => {
        vi.mocked(permissionService.getMyPermissions).mockResolvedValue([perm('despacho')] as never);
        renderView();
        await waitFor(() => expect(screen.getByRole('link', { name: /home\.attention\.approved\.label/ })).toBeInTheDocument());
        expect(orderService.countByStatus).toHaveBeenCalledTimes(1);
        expect(queryCalls()).toBe(1);
        expect(screen.queryByText('home.sales.title')).not.toBeInTheDocument();
        expect(screen.queryByText('home.sellFirst.title')).not.toBeInTheDocument();
        expect(screen.queryByText('home.recent.title')).not.toBeInTheDocument();
        expect(screen.queryByText('home.sellers.title')).not.toBeInTheDocument();
        expect(reportService.getHomeSellers).not.toHaveBeenCalled();
        expect(screen.queryByText('home.empty.title')).not.toBeInTheDocument();
    });

    it('vendedor (pedidos sin aprobar): Ventas y Ultimos pedidos; sin atencion ni Vender primero', async () => {
        vi.mocked(permissionService.getMyPermissions).mockResolvedValue([perm('pedidos')] as never);
        renderView();
        await screen.findByTestId('recent-order-row');
        await waitFor(() => expect(screen.getByRole('group', { name: 'home.sales.period.7.current' })).toBeInTheDocument());
        expect(screen.queryByText('home.attention.title')).not.toBeInTheDocument();
        expect(screen.queryByText('home.sellFirst.title')).not.toBeInTheDocument();
        expect(orderService.getPendingSummary).not.toHaveBeenCalled();
        expect(productService.getOldestLots).not.toHaveBeenCalled();
        expect(productService.getLowStockSummary).not.toHaveBeenCalled();
        expect(orderService.countByStatus).not.toHaveBeenCalled();
        // Ventas ocupa todo el ancho y Ultimos pedidos tambien: sin Vender primero no hay hueco.
        expect(section('home.sales.title').className).toMatch(/lg:col-span-3/);
        // Con pedidos.can_view el panel de vendedores se monta y consulta (la RPC limita al propio vendedor).
        expect(await screen.findByText('Marta Vendedora')).toBeInTheDocument();
        expect(reportService.getHomeSellers).toHaveBeenCalledTimes(1);
    });

    it('solo inventario: Stock bajo y Vender primero; sin Ventas ni Ultimos pedidos', async () => {
        vi.mocked(permissionService.getMyPermissions).mockResolvedValue([perm('inventario')] as never);
        renderView();
        await screen.findByTestId('sell-first-row');
        expect(await screen.findByRole('link', { name: /home\.attention\.lowStock\.label/ })).toBeInTheDocument();
        expect(screen.queryByText('home.sales.title')).not.toBeInTheDocument();
        expect(screen.queryByText('home.recent.title')).not.toBeInTheDocument();
        expect(reportService.getSalesTrend).not.toHaveBeenCalled();
        expect(orderService.getRecentOrders).not.toHaveBeenCalled();
        expect(screen.queryByText('home.sellers.title')).not.toBeInTheDocument();
        expect(reportService.getHomeSellers).not.toHaveBeenCalled();
        expect(section('home.sellFirst.title').className).toMatch(/lg:col-span-3/);
    });

    it('sin ningun permiso: saludo + mensaje minimo y cero consultas', async () => {
        vi.mocked(permissionService.getMyPermissions).mockResolvedValue([] as never);
        renderView();
        expect(await screen.findByText('home.empty.title')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('home.greeting.');
        expect(queryCalls()).toBe(0);
    });

    it('W4: perfil SIN roles -> mensaje vacio (no skeleton infinito) y cero consultas', async () => {
        const original = profile.roles;
        profile.roles = [];
        try {
            renderView();
            expect(await screen.findByText('home.empty.title')).toBeInTheDocument();
            expect(screen.queryByTestId('home-access-skeleton')).not.toBeInTheDocument();
            expect(permissionService.getMyPermissions).not.toHaveBeenCalled();
            expect(queryCalls()).toBe(0);
        } finally {
            profile.roles = original;
        }
    });

    it('W4: si getMyPermissions falla muestra error + Reintentar (NO el mensaje de pedir acceso) y reintentar recupera', async () => {
        vi.mocked(permissionService.getMyPermissions).mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(ADMIN as never);
        renderView();
        const retry = await screen.findByRole('button', { name: 'home.error.retry' });
        expect(screen.getByText('home.error.title')).toBeInTheDocument();
        expect(screen.queryByText('home.empty.title')).not.toBeInTheDocument();
        expect(queryCalls()).toBe(0);

        fireEvent.click(retry);
        expect(await screen.findByText('Alexis')).toBeInTheDocument();
        expect(screen.queryByText('home.error.title')).not.toBeInTheDocument();
        expect(permissionService.getMyPermissions).toHaveBeenCalledTimes(2);
    });

    it('mientras se resuelven los permisos no muestra el mensaje vacio', () => {
        vi.mocked(permissionService.getMyPermissions).mockReturnValue(new Promise(() => {}) as never);
        renderView();
        expect(screen.getByTestId('home-access-skeleton')).toBeInTheDocument();
        expect(screen.queryByText('home.empty.title')).not.toBeInTheDocument();
    });
});

describe('DashboardView - carga y error aislados por bloque', () => {
    it('Ultimos pedidos falla: error + Reintentar solo ahi; los demas muestran datos; reintentar recupera', async () => {
        vi.mocked(orderService.getRecentOrders).mockRejectedValueOnce(new Error('down'));
        renderView();

        const recentSection = await screen.findByRole('region', { name: 'home.recent.title' });
        const retry = await within(recentSection).findByRole('button', { name: 'home.error.retry' });
        expect(await screen.findByText('Aguacate Hass')).toBeInTheDocument();
        expect(await screen.findByRole('link', { name: /home\.attention\.pending\.label/ })).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'home.error.retry' })).toHaveLength(1);

        fireEvent.click(retry);
        expect(await screen.findByText('Alexis')).toBeInTheDocument();
        expect(orderService.getRecentOrders).toHaveBeenCalledTimes(2);
    });

    it('W1: si UNA fuente de atencion falla, las tarjetas cargadas siguen visibles, esa fuente muestra su error con Reintentar y no hay "Todo al dia"', async () => {
        vi.mocked(orderService.getPendingSummary).mockRejectedValueOnce(new Error('down'));
        renderView();
        const attention = await screen.findByRole('region', { name: 'home.attention.title' });
        expect(await within(attention).findByRole('link', { name: /home\.attention\.approved\.label/ })).toBeInTheDocument();
        expect(within(attention).getByRole('link', { name: /home\.attention\.lowStock\.label/ })).toBeInTheDocument();
        expect(within(attention).queryByRole('link', { name: /home\.attention\.pending\.label/ })).not.toBeInTheDocument();
        expect(within(attention).getByText('home.attention.sourceError|label=home.attention.pending.label')).toBeInTheDocument();
        expect(within(attention).queryByText('home.attention.allClear.title')).not.toBeInTheDocument();
        expect(within(attention).queryByText('home.error.title')).not.toBeInTheDocument();

        fireEvent.click(within(attention).getByRole('button', { name: 'home.error.retry' }));
        expect(await within(attention).findByRole('link', { name: /home\.attention\.pending\.label/ })).toBeInTheDocument();
        expect(within(attention).queryByText(/home\.attention\.sourceError/)).not.toBeInTheDocument();
        expect(orderService.getPendingSummary).toHaveBeenCalledTimes(2);
        expect(orderService.countByStatus).toHaveBeenCalledTimes(1);
    });

    it('W1: si las tres fuentes fallan sin datos, el bloque entero muestra error + Reintentar', async () => {
        vi.mocked(orderService.getPendingSummary).mockRejectedValueOnce(new Error('a'));
        vi.mocked(orderService.countByStatus).mockRejectedValueOnce(new Error('b'));
        vi.mocked(productService.getLowStockSummary).mockRejectedValueOnce(new Error('c'));
        renderView();
        const attention = await screen.findByRole('region', { name: 'home.attention.title' });
        expect(await within(attention).findByText('home.error.title')).toBeInTheDocument();
        expect(within(attention).queryByText('home.attention.allClear.title')).not.toBeInTheDocument();
        expect(within(attention).queryByText(/home\.attention\.sourceError/)).not.toBeInTheDocument();
    });

    it('W1: una fuente falla y las otras estan en 0 -> NO "Todo al dia" (solo el error de esa fuente)', async () => {
        vi.mocked(orderService.getPendingSummary).mockRejectedValueOnce(new Error('down'));
        vi.mocked(orderService.countByStatus).mockResolvedValue(0);
        vi.mocked(productService.getLowStockSummary).mockResolvedValue({ count: 0, names: [] });
        renderView();
        const attention = await screen.findByRole('region', { name: 'home.attention.title' });
        expect(await within(attention).findByText('home.attention.sourceError|label=home.attention.pending.label')).toBeInTheDocument();
        expect(within(attention).queryByText('home.attention.allClear.title')).not.toBeInTheDocument();
        expect(within(attention).queryAllByRole('link')).toHaveLength(0);
    });

    it('W3: un pedido de WhatsApp (origin web + channel whatsapp) NO dice "de la tienda"', async () => {
        vi.mocked(orderService.getPendingSummary).mockResolvedValue({ count: 1, oldest: { id: 'o1', created_at: '2026-12-14T15:00:00Z', origin: 'web', channel: 'whatsapp' } } as never);
        renderView();
        expect(await screen.findByText(/^home\.attention\.pendingWhatsapp(Age|Today)/)).toBeInTheDocument();
        expect(screen.queryByText(/home\.attention\.pendingStore/)).not.toBeInTheDocument();
    });

    it('Vender primero falla: solo ese bloque en error; Ventas sigue visible', async () => {
        vi.mocked(productService.getOldestLots).mockRejectedValueOnce(new Error('down'));
        renderView();
        const sellFirst = await screen.findByRole('region', { name: 'home.sellFirst.title' });
        await within(sellFirst).findByRole('button', { name: 'home.error.retry' });
        expect(await screen.findByRole('group', { name: 'home.sales.period.7.current' })).toBeInTheDocument();
        expect(await screen.findByText('Alexis')).toBeInTheDocument();
    });

    it('primera carga: cada bloque lento muestra su Skeleton sin bloquear a los demas', async () => {
        vi.mocked(productService.getOldestLots).mockReturnValue(new Promise(() => {}) as never);
        renderView();
        const sellFirst = await screen.findByRole('region', { name: 'home.sellFirst.title' });
        expect(within(sellFirst).getByTestId('home-skeleton')).toBeInTheDocument();
        expect(await screen.findByText('Alexis')).toBeInTheDocument();
    });
});
