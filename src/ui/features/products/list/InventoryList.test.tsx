import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import { InventoryTable } from './InventoryTable';
import { InventoryCards } from './InventoryCards';
import { InventoryList } from './InventoryList';
import type { Product } from '../../../../services/productService';

vi.mock('react-i18next', () => i18nMock());

const TODAY = new Date(2026, 11, 25);

const product = (over: Partial<Product> = {}): Product => ({
    id: 'p1', tenant_id: 't1', status: 'active', name: 'Aguacate Hass', category_id: 'c1', brand: 'Mission',
    caliber: '48', quality: 'CAT 1', shipment_number: 'L-2041', sku_sintetico: 'SKU-1', entry_date: '2026-12-01',
    available_quantity: 50, price: 12.5, image_url: null, created_at: '2026-12-01T00:00:00Z', category: 'Frutas', ...over,
});
const rows = [product(), product({ id: 'p2', name: 'Uva Red Globe', shipment_number: 'L-2042', available_quantity: 10, status: 'unavailable' })];

const mockMedia = (desktop: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: desktop && query === '(min-width: 1024px)',
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
};

afterEach(() => { // @ts-expect-error restore jsdom default (no matchMedia)
    delete window.matchMedia;
});

describe('InventoryTable', () => {
    it('renders one row per lot with the column headers and the row parts', () => {
        render(<InventoryTable rows={rows} maxStock={200} today={TODAY} />);
        ['product', 'stock', 'lot', 'quality', 'days', 'price'].forEach(k =>
            expect(screen.getByRole('columnheader', { name: `inventory.list.table.${k}` })).toBeInTheDocument());
        expect(screen.getAllByRole('row')).toHaveLength(3); // header + 2
        expect(screen.getByText('Aguacate Hass')).toBeInTheDocument();
        expect(screen.getByText('L-2042')).toBeInTheDocument();
        expect(screen.getAllByTestId('stock-bar')).toHaveLength(2);
        expect(screen.getAllByTestId('days-chip')).toHaveLength(2);
    });

    it('has no actions column nor menu without onAction (no can_edit)', () => {
        render(<InventoryTable rows={rows} maxStock={200} today={TODAY} />);
        expect(screen.queryByRole('columnheader', { name: 'inventory.list.table.actions' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /menuLabel/ })).not.toBeInTheDocument();
    });

    it('per-row menu in popover mode forwards (action, product)', () => {
        const onAction = vi.fn();
        render(<InventoryTable rows={rows} maxStock={200} today={TODAY} onAction={onAction} />);
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.row.menuLabel|name=Uva Red Globe' }));
        const menu = screen.getByRole('menu');
        expect(menu).toHaveAttribute('data-presentation', 'popover');
        // unavailable -> Reactivar
        fireEvent.click(within(menu).getByRole('menuitem', { name: 'inventory.list.menu.reactivar' }));
        expect(onAction).toHaveBeenCalledWith('reactivar', rows[1]);
    });
});

describe('InventoryCards', () => {
    it('renders one card per lot with the same information', () => {
        render(<InventoryCards rows={rows} maxStock={200} today={TODAY} />);
        expect(screen.getAllByRole('article')).toHaveLength(2);
        expect(screen.getByText('Aguacate Hass')).toBeInTheDocument();
        expect(screen.getByText('L-2041')).toBeInTheDocument();
        expect(screen.getAllByTestId('stock-bar')).toHaveLength(2);
        expect(screen.getAllByText('inventory.list.row.perBox')).toHaveLength(2);
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('opens the row menu as a sheet and forwards the action', () => {
        const onAction = vi.fn();
        render(<InventoryCards rows={rows} maxStock={200} today={TODAY} onAction={onAction} />);
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.row.menuLabel|name=Aguacate Hass' }));
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
        fireEvent.click(screen.getByRole('menuitem', { name: 'inventory.list.menu.detail' }));
        expect(onAction).toHaveBeenCalledWith('detail', rows[0]);
    });

    it('has no menu without onAction', () => {
        render(<InventoryCards rows={rows} maxStock={200} today={TODAY} />);
        expect(screen.queryByRole('button', { name: /menuLabel/ })).not.toBeInTheDocument();
    });
});

describe('InventoryList (responsive switch, loading, empty, pagination)', () => {
    const base = { rows, maxStock: 200, today: TODAY, totalCount: 60, page: 1, pageSize: 25, onPageChange: () => {} };

    it('desktop renders the table XOR cards', () => {
        mockMedia(true);
        render(<InventoryList {...base} loading={false} />);
        expect(screen.getByRole('table')).toBeInTheDocument();
        expect(screen.queryAllByRole('article')).toHaveLength(0);
    });

    it('mobile renders the cards and NOT the table', () => {
        mockMedia(false);
        render(<InventoryList {...base} loading={false} />);
        expect(screen.getAllByRole('article')).toHaveLength(2);
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('shows a skeleton (busy) while loading and no rows', () => {
        mockMedia(true);
        render(<InventoryList {...base} rows={[]} loading />);
        expect(screen.getByRole('status', { name: 'inventory.list.loading' })).toHaveAttribute('aria-busy', 'true');
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('shows the empty state when there are no results', () => {
        mockMedia(true);
        render(<InventoryList {...base} rows={[]} totalCount={0} loading={false} />);
        expect(screen.getByText('inventory.list.empty.title')).toBeInTheDocument();
        expect(screen.getByText('inventory.list.empty.description')).toBeInTheDocument();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('paginates 25 per page (60 rows -> 3 pages) and emits the new page', () => {
        mockMedia(true);
        const onPageChange = vi.fn();
        render(<InventoryList {...base} loading={false} onPageChange={onPageChange} />);
        expect(screen.getByRole('button', { name: '3' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '4' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '2' }));
        expect(onPageChange).toHaveBeenCalledWith(2);
    });

    it('pagination stays available on mobile', () => {
        mockMedia(false);
        render(<InventoryList {...base} loading={false} />);
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeInTheDocument();
    });

    it('does not render pagination for a single page', () => {
        mockMedia(true);
        render(<InventoryList {...base} totalCount={10} loading={false} />);
        expect(screen.queryByRole('button', { name: 'Siguiente' })).not.toBeInTheDocument();
    });
});
