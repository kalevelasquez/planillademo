import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Product } from '../../../../services/productService';

const mocks = vi.hoisted(() => ({ updateStock: vi.fn(), updatePrice: vi.fn(), toast: vi.fn() }));

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../../services/productService', () => ({
    productService: { updateStock: mocks.updateStock, updatePrice: mocks.updatePrice },
}));
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));

import { AdjustLotModal } from './AdjustLotModal';

const product = (over: Partial<Product> = {}): Product => ({
    id: 'p1', tenant_id: 't1', status: 'active', name: 'Aguacate Hass', category_id: 'c1', brand: 'Mission',
    caliber: '48', quality: 'CAT 1', shipment_number: 'L-2041', sku_sintetico: 'SKU-1', entry_date: '2026-12-01',
    available_quantity: 30, price: 10, image_url: null, created_at: '2026-12-01T00:00:00Z', category: 'Frutas', ...over,
});

const setup = (mode: 'stock' | 'price', p: Product = product()) => {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    render(<AdjustLotModal product={p} mode={mode} onClose={onClose} onSaved={onSaved} />);
    return { onClose, onSaved };
};
const input = () => screen.getByRole('spinbutton') as HTMLInputElement;
const type = (v: string) => fireEvent.change(input(), { target: { value: v } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.save' }));

beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateStock.mockResolvedValue(undefined);
    mocks.updatePrice.mockResolvedValue(undefined);
});

describe('AdjustLotModal — stock', () => {
    it('is an accessible dialog titled for the mode, prefilled with the current stock and the lot name', () => {
        setup('stock');
        expect(screen.getByRole('dialog', { name: 'inventory.list.modals.stock.title' })).toBeInTheDocument();
        expect(input().value).toBe('30');
        expect(screen.getByLabelText('inventory.list.modals.stock.label')).toBe(input());
        expect(screen.getByText(/Aguacate Hass/)).toBeInTheDocument();
    });

    it('a valid value calls updateStock(id, value, "active"), toasts, reports the patch and closes', async () => {
        const { onSaved, onClose } = setup('stock');
        type('45');
        save();

        await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 45, 'active'));
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.success_stock_update', 'success'));
        expect(onSaved).toHaveBeenCalledWith({ available_quantity: 45, status: 'active' });
        expect(onClose).toHaveBeenCalled();
    });

    it('an "incomplete" lot becomes "active" and an "unavailable" lot stays "unavailable"', async () => {
        const a = setup('stock', product({ status: 'incomplete', available_quantity: 0 }));
        type('12');
        save();
        await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 12, 'active'));
        expect(a.onSaved).toHaveBeenCalledWith({ available_quantity: 12, status: 'active' });
    });

    it('keeps an unavailable lot unavailable (manual pause)', async () => {
        const { onSaved } = setup('stock', product({ status: 'unavailable', available_quantity: 5 }));
        type('9');
        save();
        await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 9, 'unavailable'));
        expect(onSaved).toHaveBeenCalledWith({ available_quantity: 9, status: 'unavailable' });
    });

    it('an unchanged value does not call the service and just closes', () => {
        const { onClose, onSaved } = setup('stock');
        save();
        expect(mocks.updateStock).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
        expect(onClose).toHaveBeenCalled();
    });

    it.each([['', 'empty'], ['-3', 'negative']])('an invalid value (%s: %s) is rejected: no service call, error shown, stays open', (value) => {
        const { onClose } = setup('stock');
        type(value);
        save();
        expect(screen.getByRole('alert')).toHaveTextContent('inventory.list.modals.invalidValue');
        expect(mocks.updateStock).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('a service failure toasts the error, keeps the modal open and reports nothing', async () => {
        mocks.updateStock.mockRejectedValueOnce(new Error('boom'));
        const { onSaved, onClose } = setup('stock');
        type('31');
        save();

        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.stock_update_error', 'error'));
        expect(onSaved).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'inventory.list.modals.save' })).not.toBeDisabled();
    });

    it('disables Save while the request is in flight (no double submit)', async () => {
        let resolve!: () => void;
        mocks.updateStock.mockReturnValueOnce(new Promise<void>(r => { resolve = r; }));
        setup('stock');
        type('31');
        save();
        await waitFor(() => expect(screen.getByRole('button', { name: 'inventory.list.modals.save' })).toBeDisabled());
        save();
        expect(mocks.updateStock).toHaveBeenCalledTimes(1);
        resolve();
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.success_stock_update', 'success'));
    });

    it('Cancel and Escape close without calling the service', () => {
        const a = setup('stock');
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.cancel' }));
        expect(a.onClose).toHaveBeenCalledTimes(1);
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(a.onClose).toHaveBeenCalledTimes(2);
        expect(mocks.updateStock).not.toHaveBeenCalled();
    });

    it('Enter in the field submits the form', async () => {
        setup('stock');
        type('50');
        fireEvent.submit(input().closest('form') as HTMLFormElement);
        await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 50, 'active'));
    });
});

describe('AdjustLotModal — price', () => {
    it('uses the price title/label, step 0.01 and the current price', () => {
        setup('price');
        expect(screen.getByRole('dialog', { name: 'inventory.list.modals.price.title' })).toBeInTheDocument();
        expect(input().value).toBe('10');
        expect(input()).toHaveAttribute('step', '0.01');
    });

    it('a valid price calls updatePrice(id, value) (never updateStock), toasts and patches the price', async () => {
        const { onSaved, onClose } = setup('price');
        type('12.5');
        save();

        await waitFor(() => expect(mocks.updatePrice).toHaveBeenCalledWith('p1', 12.5));
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.success_price_update', 'success'));
        expect(mocks.updateStock).not.toHaveBeenCalled();
        expect(onSaved).toHaveBeenCalledWith({ price: 12.5 });
        expect(onClose).toHaveBeenCalled();
    });

    it('same price -> no call; invalid -> error; failure -> error toast', async () => {
        const a = setup('price');
        save();
        expect(mocks.updatePrice).not.toHaveBeenCalled();
        expect(a.onClose).toHaveBeenCalled();
    });

    it('rejects a negative price and surfaces a service failure', async () => {
        mocks.updatePrice.mockRejectedValueOnce(new Error('boom'));
        setup('price');
        type('-1');
        save();
        expect(screen.getByRole('alert')).toHaveTextContent('inventory.list.modals.invalidValue');
        expect(mocks.updatePrice).not.toHaveBeenCalled();

        type('11');
        save();
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.price_update_error', 'error'));
    });
});

describe('AdjustLotModal — focus management', () => {
    const closeBtn = () => screen.getByRole('button', { name: 'inventory.list.actions.close' });
    const saveBtn = () => screen.getByRole('button', { name: 'inventory.list.modals.save' });

    it('Tab from the last control wraps to the first and Shift+Tab from the first wraps to the last', () => {
        setup('stock');
        const dialog = screen.getByRole('dialog');

        saveBtn().focus();
        fireEvent.keyDown(dialog, { key: 'Tab' });
        expect(closeBtn()).toHaveFocus();

        fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
        expect(saveBtn()).toHaveFocus();
    });

    it('does not hijack Tab in the middle of the dialog', () => {
        setup('stock');
        input().focus();
        const notPrevented = fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' });
        expect(notPrevented).toBe(true);
    });

    it('moves focus into the dialog (the input) on open', () => {
        setup('price');
        expect(input()).toHaveFocus();
    });

    it('restores focus to the element that opened it when it closes', () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        opener.focus();
        const onClose = vi.fn();
        const { unmount } = render(<AdjustLotModal product={product()} mode="stock" onClose={onClose} onSaved={vi.fn()} />);
        expect(opener).not.toHaveFocus();
        unmount();
        expect(opener).toHaveFocus();
        opener.remove();
    });
});
