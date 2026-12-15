import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Product } from '../../../../services/productService';

vi.mock('react-i18next', () => i18nMock());

import { ProductCard } from './ProductCard';

const product = (available_quantity: number, over: Partial<Product> = {}): Product => ({
    id: 'p1', tenant_id: 't1', status: 'active', name: 'Aguacate Hass', category_id: 'c1', brand: 'Mission',
    caliber: '48', quality: 'CAT 1', shipment_number: 'L-1', sku_sintetico: 'SKU-1', entry_date: '2026-12-01',
    available_quantity, price: 10, image_url: null, created_at: '2026-12-01T00:00:00Z', category: 'Frutas', ...over,
});

const stockColor = (qty: number) => screen.getByText(String(qty), { selector: 'strong' }).className;

/** Catalogo del vendedor (R4a): "stock bajo" es `isLowStock` (< LOW_STOCK_THRESHOLD = 40), no el viejo `<= 10`. */
describe('orders/ProductCard — color de disponibilidad', () => {
    it('25 unidades es stock bajo (warning), antes era normal', () => {
        render(<ProductCard product={product(25)} />);
        expect(stockColor(25)).toContain('text-warning');
        expect(stockColor(25)).not.toContain('text-success');
    });

    it('39 es bajo y 40 es normal (frontera del umbral compartido)', () => {
        const { unmount } = render(<ProductCard product={product(39)} />);
        expect(stockColor(39)).toContain('text-warning');
        unmount();
        render(<ProductCard product={product(40)} />);
        expect(stockColor(40)).toContain('text-success');
    });

    it('un stock alto sigue en normal (success)', () => {
        render(<ProductCard product={product(120)} />);
        expect(stockColor(120)).toContain('text-success');
    });
});
