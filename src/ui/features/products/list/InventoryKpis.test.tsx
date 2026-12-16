import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import { InventoryKpis } from './InventoryKpis';
import { formatInt, formatMoney } from '../../../../utils/numberFormat';
import { AGED_LOT_DAYS, LOW_STOCK_THRESHOLD } from '../../../../config/constants';

vi.mock('react-i18next', () => i18nMock());

const kpis = { stockTotal: 30, lotCount: 2, value: 90, lowStock: 2, aged: 1 };

describe('InventoryKpis', () => {
    it('renders the four KPIs with formatted values', () => {
        render(<InventoryKpis kpis={kpis} />);
        expect(screen.getByRole('group', { name: 'inventory.list.kpi.stockTotal' })).toHaveTextContent(formatInt(30, 'es'));
        expect(screen.getByRole('group', { name: 'inventory.list.kpi.value' })).toHaveTextContent(formatMoney(90, 'es'));
        expect(screen.getByRole('group', { name: `inventory.list.kpi.lowStock` })).toHaveTextContent('2');
        expect(screen.getByRole('group', { name: `inventory.list.kpi.aged|days=${AGED_LOT_DAYS}` })).toHaveTextContent('1');
    });

    it('passes the shared thresholds to the labels', () => {
        render(<InventoryKpis kpis={kpis} />);
        expect(screen.getByText(`inventory.list.kpi.lowStockHint|threshold=${LOW_STOCK_THRESHOLD}`)).toBeInTheDocument();
    });

    it('tints low stock as alert only when there are low-stock lots', () => {
        const { rerender } = render(<InventoryKpis kpis={kpis} />);
        const value = () => screen.getByRole('group', { name: 'inventory.list.kpi.lowStock' }).querySelector('span.font-display') as HTMLElement;
        expect(value().className).toContain('text-status-alert-fg');
        rerender(<InventoryKpis kpis={{ ...kpis, lowStock: 0 }} />);
        expect(value().className).toContain('text-heading');
    });

    it('shows placeholders (not zeros) while loading', () => {
        render(<InventoryKpis kpis={{ stockTotal: 0, lotCount: 0, value: 0, lowStock: 0, aged: 0 }} loading />);
        expect(screen.getByRole('group', { name: 'inventory.list.kpi.stockTotal' })).toHaveTextContent('—');
        expect(screen.getByRole('group', { name: 'inventory.list.kpi.value' })).toHaveTextContent('—');
    });
});
