import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useToast } from '../../../../context/ToastContext';
import { productService, type Product } from '../../../../services/productService';
import { SALE_UNITS, isSaleUnit, saleUnitLabelKey, type SaleUnit } from '../../../../config/saleUnits';
import { Button } from '../../../components/Button';
import { SelectField } from '../../../components/SelectField';
import { useTenantSaleUnit } from '../components/useTenantSaleUnit';

export interface ProductUnitModalProps {
    product: Product;
    onClose: () => void;
    /** Valor guardado: la unidad propia, o null si es la del tenant ("usar la predeterminada"). */
    onSaved: (saleUnit: SaleUnit | null) => void;
}

/**
 * "Cambiar unidad de venta": preselecciona la unidad vigente (la propia o, si no tiene, la del tenant). Elegir la
 * unidad del tenant guarda NULL. Se aplica a todos los lotes del mismo producto (nombre + calibre + calidad).
 */
export const ProductUnitModal: React.FC<ProductUnitModalProps> = ({ product, onClose, onSaved }) => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const titleId = useId();
    const tenantUnit = useTenantSaleUnit();
    const [picked, setPicked] = useState<SaleUnit | null>(null);
    const [busy, setBusy] = useState(false);

    const current: SaleUnit = isSaleUnit(product.sale_unit) ? product.sale_unit : tenantUnit;
    const selected = picked ?? current;

    const handleSave = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const stored = selected === tenantUnit ? null : selected;
            await productService.updateSaleUnit(product, stored);
            onSaved(stored);
        } catch {
            showToast(t('inventory.list.modals.unit.error'), 'error');
            setBusy(false);
        }
    };

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center p-md bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={onClose}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className="bg-white rounded-lg shadow-modals w-[90vw] max-w-[26rem] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
                onClick={e => e.stopPropagation()}
                onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
            >
                <div className="flex items-start justify-between gap-sm px-lg py-md border-b border-border bg-surface/50">
                    <div className="min-w-0">
                        <h2 id={titleId} className="text-h3 text-heading">{t('inventory.list.modals.unit.title')}</h2>
                        <p className="truncate text-caption text-text-secondary">
                            {product.name} · {product.caliber} · {product.quality}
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

                <div className="flex flex-col gap-md p-lg">
                    <SelectField
                        label={t('inventory.list.modals.unit.label')}
                        options={SALE_UNITS.map(unit => ({ value: unit, label: t(saleUnitLabelKey(unit)) }))}
                        value={selected}
                        onChange={e => setPicked(isSaleUnit(e.target.value) ? e.target.value : null)}
                    />
                    <p className="text-caption text-text-secondary">{t('inventory.list.modals.unit.hint')}</p>
                    <div className="flex justify-end gap-sm">
                        <Button variant="secondary" onClick={onClose} disabled={busy}>{t('inventory.list.modals.cancel')}</Button>
                        <Button onClick={handleSave} isLoading={busy}>{t('inventory.list.modals.save')}</Button>
                    </div>
                </div>
            </div>
        </div>
    );
};
