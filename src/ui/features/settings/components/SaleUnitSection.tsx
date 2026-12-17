import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Package } from 'lucide-react';
import { Button } from '../../../components/Button';
import { SelectField } from '../../../components/SelectField';
import { useToast } from '../../../../context/ToastContext';
import { SALE_UNITS, isSaleUnit, saleUnitLabelKey, type SaleUnit } from '../../../../config/saleUnits';
import { SaleUnitError, getTenantSaleUnit, setTenantSaleUnit } from '../../../../services/tenantSaleUnitService';

/**
 * "Unidad de venta por defecto" (solo admin; el servidor tambien lo exige). Es la unidad que usan los productos
 * sin unidad propia, en la tienda y en el bot de WhatsApp.
 */
export const SaleUnitSection: React.FC = () => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const [loading, setLoading] = useState(true);
    const [saved, setSaved] = useState<SaleUnit | null>(null);
    const [value, setValue] = useState<SaleUnit | ''>('');
    const [busy, setBusy] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        getTenantSaleUnit()
            .then((unit) => {
                if (!alive) return;
                setSaved(unit);
                setValue(unit);
            })
            .catch((e) => alive && setLoadError(t(e instanceof SaleUnitError ? e.i18nKey : 'settings.saleUnit.error')))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy || !isSaleUnit(value)) return;
        setBusy(true);
        try {
            const unit = await setTenantSaleUnit(value);
            setSaved(unit);
            setValue(unit);
            showToast(t('settings.saleUnit.saved'), 'success');
        } catch (err) {
            showToast(t(err instanceof SaleUnitError ? err.i18nKey : 'settings.saleUnit.error'), 'error');
        } finally {
            setBusy(false);
        }
    };

    const options = SALE_UNITS.map((unit) => ({ value: unit, label: t(saleUnitLabelKey(unit)) }));

    return (
        <div className="bg-white rounded-lg shadow-cards border border-border overflow-hidden">
            <div className="p-md sm:p-lg border-b border-border flex items-center gap-sm">
                <Package size={20} className="text-primary shrink-0" />
                <div className="min-w-0">
                    <h2 className="text-body sm:text-h3 font-bold text-heading truncate">{t('settings.saleUnit.title')}</h2>
                    <p className="text-[10px] sm:text-caption text-text-secondary">{t('settings.saleUnit.subtitle')}</p>
                </div>
            </div>

            <div className="p-md sm:p-lg">
                {loading ? (
                    <p role="status" className="flex items-center gap-sm text-body text-text-secondary">
                        <Loader2 size={18} className="animate-spin text-primary" />
                        {t('settings.saleUnit.loading')}
                    </p>
                ) : loadError ? (
                    <p role="alert" className="text-body text-error">
                        {loadError}
                    </p>
                ) : (
                    <form onSubmit={handleSave} className="flex flex-col gap-md max-w-[28rem]">
                        <SelectField
                            id="tenant-sale-unit"
                            label={t('settings.saleUnit.label')}
                            options={options}
                            value={value}
                            onChange={(e) => setValue(isSaleUnit(e.target.value) ? e.target.value : '')}
                        />
                        <p className="text-caption text-text-secondary">{t('settings.saleUnit.help')}</p>
                        <div className="flex gap-sm">
                            <Button type="submit" disabled={busy || value === '' || value === saved}>
                                {t('settings.saleUnit.save')}
                            </Button>
                        </div>
                    </form>
                )}
            </div>
        </div>
    );
};
