import { supabase } from './authService';
import { DEFAULT_SALE_UNIT, isSaleUnit, type SaleUnit } from '../config/saleUnits';

/**
 * tenantSaleUnitService.ts
 * Unidad de venta por defecto del tenant (`tenants.default_sale_unit`) via RPCs `get_/set_tenant_sale_unit`
 * (whatsapp-bot-2b). El servidor exige rol admin y valida la lista cerrada (22023 invalid_unit).
 */

export type SaleUnitErrorKey =
    | 'settings.saleUnit.invalid'
    | 'settings.saleUnit.adminOnly'
    | 'settings.saleUnit.error';

export class SaleUnitError extends Error {
    readonly i18nKey: SaleUnitErrorKey;
    constructor(i18nKey: SaleUnitErrorKey) {
        super(i18nKey);
        this.name = 'SaleUnitError';
        this.i18nKey = i18nKey;
    }
}

const toSaleUnitError = (error: unknown): SaleUnitError => {
    const code = (error as { code?: string } | null)?.code;
    if (code === '42501') return new SaleUnitError('settings.saleUnit.adminOnly');
    if (code === '22023') return new SaleUnitError('settings.saleUnit.invalid');
    // El mensaje de la BD nunca se expone.
    return new SaleUnitError('settings.saleUnit.error');
};

const cleanUnit = (value: unknown): SaleUnit => (isSaleUnit(value) ? value : DEFAULT_SALE_UNIT);

/** Unidad por defecto vigente del tenant (`unidad` si el valor falta o no es reconocido). */
export async function getTenantSaleUnit(): Promise<SaleUnit> {
    try {
        const { data, error } = await supabase.rpc('get_tenant_sale_unit');
        if (error) throw toSaleUnitError(error);
        return cleanUnit(data);
    } catch (e) {
        throw e instanceof SaleUnitError ? e : toSaleUnitError(e);
    }
}

/** Cambia la unidad por defecto del tenant (solo admin). Devuelve la unidad guardada. */
export async function setTenantSaleUnit(unit: SaleUnit): Promise<SaleUnit> {
    try {
        const { data, error } = await supabase.rpc('set_tenant_sale_unit', { p_unit: unit });
        if (error) throw toSaleUnitError(error);
        return cleanUnit(data);
    } catch (e) {
        throw e instanceof SaleUnitError ? e : toSaleUnitError(e);
    }
}
