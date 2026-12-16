import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { CustomerKpis } from './customerKpis';
import { formatMoney } from '../../../../utils/numberFormat';

vi.mock('react-i18next', () => i18nMock());

import { ProfileKpis } from './ProfileKpis';

const kpis = (over: Partial<CustomerKpis> = {}): CustomerKpis => ({
    totalAmount: 1234.5,
    saleCount: 8,
    cadence: { days: 5, weekday: 2 },
    lastSale: { iso: '2026-12-01T18:00:00.000Z', daysAgo: 3 },
    ...over,
});

const card = (label: string) => within(screen.getByRole('group', { name: label }));

describe('ProfileKpis', () => {
    it('muestra total comprado con "En N pedidos"', () => {
        render(<ProfileKpis kpis={kpis()} />);
        const c = card('customerProfile.kpi.total.label');
        expect(c.getByText(formatMoney(1234.5, 'es'))).toBeInTheDocument();
        expect(c.getByText(/customerProfile\.kpi\.total\.hint\|count=8/)).toBeInTheDocument();
    });

    it('cadencia "cada N días" con día de la semana', () => {
        render(<ProfileKpis kpis={kpis()} />);
        const c = card('customerProfile.kpi.cadence.label');
        expect(c.getByText(/customerProfile\.cadence\.everyDays\|count=5/)).toBeInTheDocument();
        expect(c.getByText(/customerProfile\.cadence\.onWeekday\|weekday=martes/)).toBeInTheDocument();
    });

    it('cadencia de 7 días muestra "cada semana"', () => {
        render(<ProfileKpis kpis={kpis({ cadence: { days: 7, weekday: null } })} />);
        const c = card('customerProfile.kpi.cadence.label');
        expect(c.getByText('customerProfile.cadence.everyWeek')).toBeInTheDocument();
    });

    it('sin datos suficientes cuando no hay cadencia', () => {
        render(<ProfileKpis kpis={kpis({ cadence: null })} />);
        expect(card('customerProfile.kpi.cadence.label').getByText('customerProfile.kpi.cadence.insufficient')).toBeInTheDocument();
    });

    it('sin comprar desde: "hace N días" + fecha del último pedido, tono neutral', () => {
        render(<ProfileKpis kpis={kpis()} />);
        const c = card('customerProfile.kpi.lastSale.label');
        const value = c.getByText(/customerProfile\.kpi\.lastSale\.daysAgo\|count=3/);
        expect(value.className).not.toContain('alert');
        expect(c.getByText(/customerProfile\.kpi\.lastSale\.on\|date=1 dic/)).toBeInTheDocument();
    });

    it('daysAgo 0 muestra "hoy"', () => {
        render(<ProfileKpis kpis={kpis({ lastSale: { iso: '2026-12-04T18:00:00.000Z', daysAgo: 0 } })} />);
        expect(card('customerProfile.kpi.lastSale.label').getByText('customerProfile.kpi.lastSale.today')).toBeInTheDocument();
    });

    it('sin compras: "Aún no tiene compras" y ningún valor inventado', () => {
        render(<ProfileKpis kpis={{ totalAmount: 0, saleCount: 0, cadence: null, lastSale: null }} />);
        expect(screen.getByText('customerProfile.kpi.noSales')).toBeInTheDocument();
        expect(card('customerProfile.kpi.total.label').getByText(formatMoney(0, 'es'))).toBeInTheDocument();
        expect(card('customerProfile.kpi.lastSale.label').getByText('—')).toBeInTheDocument();
    });
});
