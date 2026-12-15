import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Button } from '../../../components/Button';
import { useToast } from '../../../../context/ToastContext';
import { productService } from '../../../../services/productService';
import type { Product } from '../../../../services/productService';
import { statusAfterStockEdit } from './lotRules';

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type AdjustLotMode = 'stock' | 'price';

export interface AdjustLotModalProps {
    product: Product;
    mode: AdjustLotMode;
    onClose: () => void;
    /** Cambios ya persistidos: el contenedor parchea la fila y refresca el resumen (sin recargar la lista). */
    onSaved: (patch: Partial<Product>) => void;
}

/**
 * Modal pequeno para "Ajustar stock" / "Cambiar precio" de un lote. Reemplaza los editores inline: mismas
 * llamadas (`updateStock` con `statusAfterStockEdit`, `updatePrice`), mismos toasts y la misma regla de
 * "sin cambio => no llama al servicio". Solo acepta numeros finitos >= 0 (el `min="0"` del input anterior);
 * un campo vacio se rechaza en vez de convertirse en 0 en silencio.
 */
export const AdjustLotModal: React.FC<AdjustLotModalProps> = ({ product, mode, onClose, onSaved }) => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const titleId = useId();
    const inputId = useId();
    const errorId = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const isStock = mode === 'stock';
    const current = isStock ? product.available_quantity : product.price;

    const [raw, setRaw] = useState(String(current));
    const [invalid, setInvalid] = useState(false);
    const [saving, setSaving] = useState(false);

    // Foco inicial en el campo y, al cerrar, de vuelta al elemento que abrio el modal (mismo criterio que SidePanel).
    useEffect(() => {
        const opener = document.activeElement as HTMLElement | null;
        inputRef.current?.focus();
        inputRef.current?.select();
        return () => { opener?.focus?.(); };
    }, []);

    /** Esc cierra; Tab da la vuelta dentro del dialogo (trampa de foco). */
    const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Escape') { onClose(); return; }
        if (e.key !== 'Tab') return;
        const nodes = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === dialogRef.current)) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && active === last) {
            e.preventDefault();
            first.focus();
        }
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (saving) return;

        const value = Number(raw);
        if (raw.trim() === '' || !Number.isFinite(value) || value < 0) {
            setInvalid(true);
            return;
        }
        if (value === current) {
            onClose();
            return;
        }

        setSaving(true);
        try {
            if (isStock) {
                const status = statusAfterStockEdit(product.status);
                await productService.updateStock(product.id, value, status);
                showToast(t('products.success_stock_update'), 'success');
                onSaved({ available_quantity: value, status });
            } else {
                await productService.updatePrice(product.id, value);
                showToast(t('products.success_price_update'), 'success');
                onSaved({ price: value });
            }
            onClose();
        } catch (error) {
            console.error(isStock ? 'Error updating stock:' : 'Error updating price:', error);
            showToast(t(isStock ? 'products.stock_update_error' : 'products.price_update_error'), 'error');
            setSaving(false);
        }
    };

    const prefix = isStock ? 'inventory.list.modals.stock' : 'inventory.list.modals.price';

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center p-md bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={onClose}
        >
            <div
                ref={dialogRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className="bg-white rounded-lg shadow-modals focus:outline-none w-[90vw] max-w-[26rem] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
                onClick={e => e.stopPropagation()}
                onKeyDown={onKeyDown}
            >
                <div className="flex items-start justify-between gap-sm px-lg py-md border-b border-border bg-surface/50">
                    <div className="min-w-0">
                        <h2 id={titleId} className="text-h3 text-heading">{t(`${prefix}.title`)}</h2>
                        <p className="truncate text-caption text-text-secondary">
                            {product.name} · {product.shipment_number}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={t('inventory.list.actions.close')}
                        className="p-xs text-text-secondary hover:bg-white hover:text-error rounded-sm transition-colors"
                    >
                        <X size={20} />
                    </button>
                </div>

                <form onSubmit={e => { void submit(e); }} noValidate className="flex flex-col gap-md p-lg">
                    <div className="flex flex-col gap-1.5">
                        <label htmlFor={inputId} className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                            {t(`${prefix}.label`)}
                        </label>
                        <input
                            ref={inputRef}
                            id={inputId}
                            type="number"
                            inputMode={isStock ? 'numeric' : 'decimal'}
                            min="0"
                            step={isStock ? '1' : '0.01'}
                            value={raw}
                            onChange={e => { setRaw(e.target.value); setInvalid(false); }}
                            aria-invalid={invalid}
                            aria-describedby={invalid ? errorId : undefined}
                            disabled={saving}
                            className={`w-full rounded-lg border bg-white px-4 py-2.5 text-sm font-medium text-heading outline-none transition-all focus:ring-4 ${
                                invalid ? 'border-error focus:ring-error/10' : 'border-gray-200 focus:border-primary focus:ring-primary/10'
                            }`}
                        />
                        {invalid && (
                            <p id={errorId} role="alert" className="text-[11px] font-medium text-error">
                                {t('inventory.list.modals.invalidValue')}
                            </p>
                        )}
                    </div>

                    <div className="flex justify-end gap-sm pt-md border-t border-border">
                        <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
                            {t('inventory.list.modals.cancel')}
                        </Button>
                        <Button type="submit" disabled={saving}>
                            {t('inventory.list.modals.save')}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
};
