/** Mobile de Despacho (R3a, 3.6): Tabs por estado ligadas a `tab`, columnas inactivas ocultas, panel a pantalla completa. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { i18nMock, makeDispatchOrder } from './dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());
vi.mock('./useDispatcherOptions', () => ({ useDispatcherOptions: () => ({ options: [] }) }));
vi.mock('../../../store/authStore', () => ({
    useAuthStore: () => ({ profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } }),
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../hooks/useCanApproveOrders', () => ({
    useOrderApproval: () => ({
        canApprove: false, canDispatch: true, canDispatchEdit: true, canDispatchCancel: true, isLoading: false,
    }),
}));
vi.mock('../../../services/authService', () => ({
    supabase: {
        channel: () => ({ on() { return this; }, subscribe() { return this; } }),
        removeChannel: vi.fn(),
    },
}));
vi.mock('../orders/hooks/useOrderActions', () => ({
    useOrderActions: () => ({
        pdfState: 'idle', pdfBlobUrl: null, pdfOrderNum: '', pdfCustomerName: null,
        handleViewOrder: vi.fn(), handleClosePDF: vi.fn(), fetchingDetailId: null,
    }),
}));

import { orderService } from '../../../services/orderService';
import { DispatcherDashboard } from './DispatcherDashboard';

const Probe = () => <div data-testid="search">{useLocation().search}</div>;
const col = (id: string, count: number, status: string) => ({
    data: [makeDispatchOrder({ id, status, order_number: `PED-1-${id}`, customerName: `Cli ${id}` })], count, error: null,
});

const mount = (url = '/despacho') => render(
    <MemoryRouter initialEntries={[url]}><DispatcherDashboard /><Probe /></MemoryRouter>
);
const classesOf = (column: string) => screen.getByTestId(`dispatch-column-${column}`).className.split(/\s+/);

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
    vi.spyOn(orderService, 'getDispatchColumns').mockResolvedValue({
        'por-preparar': col('a1', 14, 'Approved'),
        'en-preparacion': col('b1', 3, 'In Preparation'),
        entregados: col('c1', 7, 'Delivered'),
    } as never);
    vi.spyOn(orderService, 'getDispatchOrder').mockResolvedValue(null);
});
afterEach(() => { vi.restoreAllMocks(); window.matchMedia = originalMatchMedia; });

describe('DispatcherDashboard mobile', () => {
    it('renders 3 tabs (below lg) with the REAL counts and the first one selected by default', async () => {
        mount();
        await screen.findByText('Cli a1');
        const tabs = within(screen.getByRole('tablist')).getAllByRole('tab');
        expect(tabs.map(t => t.textContent)).toEqual([
            'dispatch.board.porPreparar.title14',
            'dispatch.board.enPreparacion.title3',
            'dispatch.board.entregados.title7',
        ]);
        expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tablist').parentElement!.className).toContain('lg:hidden');
    });

    it('only the active column is visible below lg (inactive ones are "hidden lg:flex")', async () => {
        mount();
        await screen.findByText('Cli a1');
        expect(classesOf('por-preparar')).toContain('flex');
        expect(classesOf('por-preparar')).not.toContain('hidden');
        for (const id of ['en-preparacion', 'entregados']) {
            expect(classesOf(id)).toContain('hidden');
            expect(classesOf(id)).toContain('lg:flex');
            expect(classesOf(id)).not.toContain('flex');
        }
    });

    it('selecting a tab writes `tab` to the URL and swaps the visible column', async () => {
        mount();
        await screen.findByText('Cli a1');
        fireEvent.click(screen.getByRole('tab', { name: /dispatch\.board\.enPreparacion\.title/ }));
        await waitFor(() => expect(screen.getByTestId('search').textContent).toBe('?tab=en-preparacion'));
        expect(classesOf('en-preparacion')).not.toContain('hidden');
        expect(classesOf('por-preparar')).toContain('hidden');
    });

    it('restores the active tab from the URL', async () => {
        mount('/despacho?tab=entregados');
        await screen.findByText('Cli c1');
        expect(screen.getByRole('tab', { name: /dispatch\.board\.entregados\.title/ })).toHaveAttribute('aria-selected', 'true');
        expect(classesOf('entregados')).not.toContain('hidden');
    });

    it('the container keeps clearance for the bottom nav (pb-24)', async () => {
        const { container } = mount();
        await screen.findByText('Cli a1');
        expect((container.firstElementChild as HTMLElement).className).toContain('pb-24');
    });

    it('the panel is full width below md (w-full md:w-[36rem])', async () => {
        mount('/despacho?pedido=a1');
        const dialog = await screen.findByRole('dialog');
        expect(dialog.className).toContain('w-full');
        expect(dialog.className).toContain('md:w-[36rem]');
    });

    it('card menu is a bottom sheet on mobile and a popover on desktop', async () => {
        window.matchMedia = vi.fn().mockImplementation((q: string) => ({
            matches: q === '(max-width: 767px)', addEventListener() {}, removeEventListener() {},
        })) as unknown as typeof window.matchMedia;
        const { unmount } = mount();
        await screen.findByText('Cli a1');
        fireEvent.click(within(screen.getAllByTestId('dispatch-card')[0]).getByRole('button', { name: 'dispatch.card.menu' }));
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
        unmount();

        window.matchMedia = vi.fn().mockImplementation(() => ({
            matches: false, addEventListener() {}, removeEventListener() {},
        })) as unknown as typeof window.matchMedia;
        mount();
        await screen.findByText('Cli a1');
        fireEvent.click(within(screen.getAllByTestId('dispatch-card')[0]).getByRole('button', { name: 'dispatch.card.menu' }));
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'popover');
    });
});
