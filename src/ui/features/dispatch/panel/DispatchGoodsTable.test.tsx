import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { i18nMock } from '../dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { DispatchGoodsTable } from './DispatchGoodsTable';
import type { OrderItemDetail } from '../../../../services/orderService';

const item = (id: string, name: string, over: Record<string, unknown> = {}, quantity = 5): OrderItemDetail =>
    ({
        id, quantity,
        products: { id: `p-${id}`, name, caliber: '48S', quality: 'Premium', shipment_number: 'EMB-2611-05', image_url: null, ...over },
    }) as unknown as OrderItemDetail;

const ITEMS = [item('i1', 'Aguacate Hass'), item('i2', 'Banano', { shipment_number: null, caliber: null, quality: null }, 12)];

afterEach(() => vi.restoreAllMocks());

describe('DispatchGoodsTable', () => {
    it('renders product, lot/quality and boxes per item', () => {
        render(<DispatchGoodsTable items={ITEMS} />);
        expect(screen.getByText('Aguacate Hass')).toBeInTheDocument();
        expect(screen.getByText('EMB-2611-05')).toBeInTheDocument();
        expect(screen.getByText(/48S/)).toBeInTheDocument();
        expect(screen.getByText(/Premium/)).toBeInTheDocument();
        expect(screen.getByText('12')).toBeInTheDocument();
        expect(screen.getByText('5')).toBeInTheDocument();
    });

    it('shows "X de N cargado" and the toggle updates the counter both ways', () => {
        render(<DispatchGoodsTable items={ITEMS} />);
        expect(screen.getByText('dispatch.panel.loaded|loaded=0,total=2')).toBeInTheDocument();

        const boxes = screen.getAllByRole('checkbox');
        fireEvent.click(boxes[0]);
        expect(screen.getByText('dispatch.panel.loaded|loaded=1,total=2')).toBeInTheDocument();
        fireEvent.click(boxes[1]);
        expect(screen.getByText('dispatch.panel.loaded|loaded=2,total=2')).toBeInTheDocument();
        fireEvent.click(boxes[0]);
        expect(screen.getByText('dispatch.panel.loaded|loaded=1,total=2')).toBeInTheDocument();
    });

    it('never persists: no network call when toggling', () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
        render(<DispatchGoodsTable items={ITEMS} />);
        fireEvent.click(screen.getAllByRole('checkbox')[0]);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('never blocks: everything unchecked renders and nothing is disabled', () => {
        render(<DispatchGoodsTable items={ITEMS} />);
        screen.getAllByRole('checkbox').forEach(c => expect(c).not.toBeDisabled());
    });

    it('product without photo shows a placeholder and no broken <img>', () => {
        const { container } = render(<DispatchGoodsTable items={ITEMS} />);
        expect(screen.getAllByTestId('goods-photo-placeholder')).toHaveLength(2);
        expect(container.querySelector('img')).toBeNull();
    });

    it('product with photo renders the image', () => {
        const { container } = render(<DispatchGoodsTable items={[item('i3', 'Mango', { image_url: 'https://img/x.png' })]} />);
        expect(container.querySelector('img')?.getAttribute('src')).toBe('https://img/x.png');
        expect(screen.queryByTestId('goods-photo-placeholder')).not.toBeInTheDocument();
    });

    it('empty list renders no checkboxes and a 0 de 0 counter', () => {
        render(<DispatchGoodsTable items={[]} />);
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
        expect(screen.getByText('dispatch.panel.loaded|loaded=0,total=0')).toBeInTheDocument();
    });
});
