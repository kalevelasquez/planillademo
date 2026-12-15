import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Product } from '../../../../services/productService';

vi.mock('react-i18next', () => i18nMock());

import { ProductListItem } from './ProductListItem';

const product = (available_quantity: number): Product => ({
    id: 'p1', tenant_id: 't1', status: 'active', name: 'Aguacate Hass', category_id: 'c1', brand: 'Mission',
    caliber: '48', quality: 'CAT 1', shipment_number: 'L-1', sku_sintetico: 'SKU-1', entry_date: '2026-12-01',
    available_quantity, price: 10, image_url: null, created_at: '2026-12-01T00:00:00Z', category: 'Frutas',
});

const desktopColor = (qty: number) => screen.getByText(String(qty)).className;
/** El span movil lleva el texto "catalog.dispo_label <qty> <unid.>" y la clase de color en si mismo. */
const mobileColor = (qty: number) => screen.getByText(`catalog.dispo_label ${qty}`).className;

/** Catalogo del vendedor (R4a): "stock bajo" es `isLowStock` (< 40), no el viejo `<= 10`. */
describe('orders/ProductListItem — color de disponibilidad', () => {
    it('25 unidades es stock bajo (warning) en desktop y movil', () => {
        render(<ProductListItem product={product(25)} />);
        expect(desktopColor(25)).toContain('text-warning');
        expect(mobileColor(25)).toContain('text-warning');
    });

    it('39 es bajo y 40 es normal (frontera del umbral compartido)', () => {
        const { unmount } = render(<ProductListItem product={product(39)} />);
        expect(desktopColor(39)).toContain('text-warning');
        expect(mobileColor(39)).toContain('text-warning');
        unmount();
        render(<ProductListItem product={product(40)} />);
        expect(desktopColor(40)).toContain('text-success');
        expect(mobileColor(40)).toContain('text-success');
    });

    it('un stock alto sigue en normal (success)', () => {
        render(<ProductListItem product={product(120)} />);
        expect(desktopColor(120)).toContain('text-success');
    });
});
