import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import {
    StockCell, DaysChip, QualityChip, PriceCell, LotProductCell, LotMeta, LotActionsMenu,
} from './InventoryRowParts';
import { buildLotMenuItems } from './lotMenu';

const LABELS = {
    detail: 'inventory.list.menu.detail', adjustStock: 'inventory.list.menu.adjustStock', changePrice: 'inventory.list.menu.changePrice',
    changePhoto: 'inventory.list.menu.changePhoto', changeUnit: 'inventory.list.menu.changeUnit', darDeBaja: 'inventory.list.menu.darDeBaja', reactivar: 'inventory.list.menu.reactivar',
};
import { formatMoney } from '../../../../utils/numberFormat';
import type { Product } from '../../../../services/productService';

vi.mock('react-i18next', () => i18nMock());

const product = (over: Partial<Product> = {}): Product => ({
    id: 'p1', tenant_id: 't1', status: 'active', name: 'Aguacate Hass', category_id: 'c1', brand: 'Mission',
    caliber: '48', quality: 'CAT 1', shipment_number: 'L-2041', sku_sintetico: 'SKU-1', entry_date: '2026-12-01',
    available_quantity: 50, price: 12.5, image_url: null, created_at: '2026-12-01T00:00:00Z', category: 'Frutas', ...over,
});

const TODAY = new Date(2026, 11, 25); // 25-dic-2026 (local)

describe('StockCell', () => {
    it('shows the quantity with the unit and a bar relative to the GLOBAL max (50/200 = 0.25)', () => {
        render(<StockCell qty={50} maxStock={200} />);
        expect(screen.getByText('inventory.list.row.boxes|count=50')).toBeInTheDocument();
        expect(screen.getByTestId('stock-bar')).toHaveAttribute('data-ratio', '0.25');
        expect(screen.getByTestId('stock-bar-fill').style.width).toBe('25%');
    });

    it('stock 39 is low: red bar and "Stock bajo" label', () => {
        render(<StockCell qty={39} maxStock={200} />);
        expect(screen.getByText('inventory.list.row.lowStock')).toBeInTheDocument();
        expect(screen.getByTestId('stock-bar-fill').className).toContain('bg-error');
    });

    it('stock 40 is normal: neither red bar nor label', () => {
        render(<StockCell qty={40} maxStock={200} />);
        expect(screen.queryByText('inventory.list.row.lowStock')).not.toBeInTheDocument();
        expect(screen.getByTestId('stock-bar-fill').className).not.toContain('bg-error');
    });

    it('an unavailable (dado de baja) lot never shows the "Stock bajo" label nor the red bar, even below the threshold', () => {
        render(<StockCell qty={5} maxStock={200} unavailable />);
        expect(screen.queryByText('inventory.list.row.lowStock')).not.toBeInTheDocument();
        expect(screen.getByTestId('stock-bar-fill').className).not.toContain('bg-error');
        expect(screen.getByText('inventory.list.row.boxes|count=5')).toBeInTheDocument();
    });

    it('clamps negative stock and a zero/invalid max to an empty bar', () => {
        const { rerender } = render(<StockCell qty={-5} maxStock={200} />);
        expect(screen.getByTestId('stock-bar')).toHaveAttribute('data-ratio', '0');
        rerender(<StockCell qty={10} maxStock={0} />);
        expect(screen.getByTestId('stock-bar')).toHaveAttribute('data-ratio', '0');
    });

    it('caps the bar at 100% when the qty exceeds the max', () => {
        render(<StockCell qty={300} maxStock={200} />);
        expect(screen.getByTestId('stock-bar')).toHaveAttribute('data-ratio', '1');
    });
});

describe('DaysChip', () => {
    it('highlights >= 24 days (boundary) and not 23', () => {
        const { rerender } = render(<DaysChip entryDate="2026-12-01" today={TODAY} />); // 24 d
        expect(screen.getByTestId('days-chip')).toHaveTextContent('inventory.list.row.daysValue|count=24');
        expect(screen.getByTestId('days-chip').className).toContain('text-status-alert-fg');
        rerender(<DaysChip entryDate="2026-12-02" today={TODAY} />); // 23 d
        expect(screen.getByTestId('days-chip').className).not.toContain('text-status-alert-fg');
    });

    it('a recent lot (10 days) is not highlighted', () => {
        render(<DaysChip entryDate="2026-12-15" today={TODAY} />);
        expect(screen.getByTestId('days-chip')).toHaveTextContent('count=10');
        expect(screen.getByTestId('days-chip').className).not.toContain('text-status-alert-fg');
    });

    it('NULL entry date shows N/D without highlight', () => {
        render(<DaysChip entryDate={null} today={TODAY} />);
        expect(screen.getByTestId('days-chip')).toHaveTextContent('inventory.list.row.daysNA');
        expect(screen.getByTestId('days-chip').className).not.toContain('text-status-alert-fg');
    });
});

describe('QualityChip / PriceCell', () => {
    it('shows quality as a chip plus the caliber', () => {
        render(<QualityChip quality="CAT 1" caliber="48" />);
        expect(screen.getByText('CAT 1')).toBeInTheDocument();
        expect(screen.getByText('inventory.list.row.caliber|caliber=48')).toBeInTheDocument();
    });

    it('omits the caliber when empty', () => {
        render(<QualityChip quality="CAT 1" caliber="" />);
        expect(screen.queryByText(/inventory\.list\.row\.caliber/)).not.toBeInTheDocument();
    });

    it('shows the price formatted with the "por caja" label from i18n', () => {
        render(<PriceCell price={12.5} />);
        expect(screen.getByText(formatMoney(12.5, 'es'))).toBeInTheDocument();
        expect(screen.getByText('inventory.list.row.perBox')).toBeInTheDocument();
    });
});

describe('LotProductCell / LotMeta', () => {
    it('shows name, code, brand and category; falls back when there is no code', () => {
        const { rerender } = render(<LotProductCell product={product()} />);
        expect(screen.getByText('Aguacate Hass')).toBeInTheDocument();
        expect(screen.getByText('SKU-1')).toBeInTheDocument();
        expect(screen.getByText('Mission · Frutas')).toBeInTheDocument();
        rerender(<LotProductCell product={product({ sku_sintetico: undefined })} />);
        expect(screen.getByText('inventory.list.row.noCode')).toBeInTheDocument();
    });

    it('marks unavailable lots with a "dado de baja" badge', () => {
        render(<LotProductCell product={product({ status: 'unavailable' })} />);
        expect(screen.getByText('inventory.list.row.unavailable')).toBeInTheDocument();
    });

    it('LotMeta shows the lot number and the entry date', () => {
        render(<LotMeta product={product()} />);
        expect(screen.getByText('L-2041')).toBeInTheDocument();
        expect(screen.getByText('inventory.list.row.entry|date=2026-12-01')).toBeInTheDocument();
    });
});

describe('buildLotMenuItems / LotActionsMenu', () => {
    it('offers EXACTLY six actions: detail, stock, price, photo, unit and Dar de baja (active/incomplete) or Reactivar (unavailable)', () => {
        const ids = (s: Product['status']) => buildLotMenuItems(s, LABELS).map(i => i.id);
        expect(ids('active')).toEqual(['detail', 'stock', 'price', 'photo', 'unit', 'baja']);
        expect(ids('incomplete')).toEqual(['detail', 'stock', 'price', 'photo', 'unit', 'baja']);
        expect(ids('unavailable')).toEqual(['detail', 'stock', 'price', 'photo', 'unit', 'reactivar']);
    });

    it('the destructive baja item is separated and labelled from i18n', () => {
        const items = buildLotMenuItems('active', LABELS);
        expect(items.map(i => i.label).slice(0, 5)).toEqual([
            'inventory.list.menu.detail', 'inventory.list.menu.adjustStock',
            'inventory.list.menu.changePrice', 'inventory.list.menu.changePhoto', 'inventory.list.menu.changeUnit',
        ]);
        expect(items[5]).toMatchObject({ id: 'baja', label: 'inventory.list.menu.darDeBaja', tone: 'destructive', separatorBefore: true });
    });

    it('opens from a labelled trigger, calls onSelect(action, product) and respects the presentation', () => {
        const onSelect = vi.fn();
        const p = product();
        render(<LotActionsMenu product={p} onSelect={onSelect} presentation="sheet" />);
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.row.menuLabel|name=Aguacate Hass' }));
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
        fireEvent.click(screen.getByRole('menuitem', { name: 'inventory.list.menu.detail' }));
        expect(onSelect).toHaveBeenCalledWith('detail', p);
    });
});
