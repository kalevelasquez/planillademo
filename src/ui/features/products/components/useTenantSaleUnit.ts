import { useEffect, useState } from 'react';
import { DEFAULT_SALE_UNIT, type SaleUnit } from '../../../../config/saleUnits';
import { getTenantSaleUnit } from '../../../../services/tenantSaleUnitService';

/**
 * Unidad de venta por defecto del tenant para los formularios de producto. Arranca en `unidad` y se actualiza
 * cuando llega la lectura; si falla (p. ej. el RPC exige admin) se queda en `unidad`.
 */
export const useTenantSaleUnit = (): SaleUnit => {
    const [unit, setUnit] = useState<SaleUnit>(DEFAULT_SALE_UNIT);
    useEffect(() => {
        let alive = true;
        getTenantSaleUnit()
            .then((u) => { if (alive) setUnit(u); })
            .catch(() => { /* sin permiso o sin red: se mantiene la unidad de respaldo */ });
        return () => { alive = false; };
    }, []);
    return unit;
};
