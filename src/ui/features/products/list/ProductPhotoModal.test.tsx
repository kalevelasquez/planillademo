import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Product } from '../../../../services/productService';

const mocks = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
// El control de imagen real NO cambia: se stubea para verificar el contrato (props que recibe y callbacks).
vi.mock('../components/ProductImageControl', () => ({
    ProductImageControl: (props: { product: { image_url?: string | null }; canEdit: boolean; onChange: (u: string | null) => void; onError: (m: string) => void }) => (
        <div data-testid="image-control" data-can-edit={String(props.canEdit)} data-image={props.product.image_url ?? ''}>
            <button onClick={() => props.onChange('https://cdn/new.png')}>stub-upload</button>
            <button onClick={() => props.onChange(null)}>stub-remove</button>
            <button onClick={() => props.onError('Archivo invalido')}>stub-error</button>
        </div>
    ),
}));

import { ProductPhotoModal } from './ProductPhotoModal';

const product: Product = {
    id: 'p1', tenant_id: 't1', status: 'active', name: 'Aguacate Hass', category_id: 'c1', brand: 'Mission',
    caliber: '48', quality: 'CAT 1', shipment_number: 'L-2041', sku_sintetico: 'SKU-1', entry_date: '2026-12-01',
    available_quantity: 30, price: 10, image_url: 'https://cdn/old.png', created_at: '2026-12-01T00:00:00Z', category: 'Frutas',
};

beforeEach(() => vi.clearAllMocks());

describe('ProductPhotoModal', () => {
    it('wraps ProductImageControl (editable) inside an accessible dialog for the lot', () => {
        render(<ProductPhotoModal product={product} onClose={vi.fn()} onChange={vi.fn()} />);
        expect(screen.getByRole('dialog', { name: 'inventory.list.modals.photo.title' })).toBeInTheDocument();
        const control = screen.getByTestId('image-control');
        expect(control).toHaveAttribute('data-can-edit', 'true');
        expect(control).toHaveAttribute('data-image', 'https://cdn/old.png');
        expect(screen.getByText(/Aguacate Hass/)).toBeInTheDocument();
    });

    it('forwards the new URL (or null on removal) to the container for the group patch, and shows it', () => {
        const onChange = vi.fn();
        render(<ProductPhotoModal product={product} onClose={vi.fn()} onChange={onChange} />);

        fireEvent.click(screen.getByText('stub-upload'));
        expect(onChange).toHaveBeenLastCalledWith('https://cdn/new.png');
        expect(screen.getByTestId('image-control')).toHaveAttribute('data-image', 'https://cdn/new.png');

        fireEvent.click(screen.getByText('stub-remove'));
        expect(onChange).toHaveBeenLastCalledWith(null);
        expect(screen.getByTestId('image-control')).toHaveAttribute('data-image', '');
    });

    it('control errors surface as an error toast', () => {
        render(<ProductPhotoModal product={product} onClose={vi.fn()} onChange={vi.fn()} />);
        fireEvent.click(screen.getByText('stub-error'));
        expect(mocks.toast).toHaveBeenCalledWith('Archivo invalido', 'error');
    });

    it('closes from the Close button and with Escape', () => {
        const onClose = vi.fn();
        render(<ProductPhotoModal product={product} onClose={onClose} onChange={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.actions.close' }));
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});
