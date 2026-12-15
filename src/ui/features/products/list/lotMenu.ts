import type { MenuItem } from '../../../components/RowActionsMenu';
import type { Product } from '../../../../services/productService';
import { canDarDeBaja } from './lotRules';

/** Acciones del menu de fila (exactamente cinco; no existe "Editar producto"). */
export type LotAction = 'detail' | 'stock' | 'price' | 'photo' | 'baja' | 'reactivar';

export interface LotMenuLabels {
    detail: string;
    adjustStock: string;
    changePrice: string;
    changePhoto: string;
    darDeBaja: string;
    reactivar: string;
}

/** Items del menu segun el estado del lote (Reactivar solo para `unavailable`). Los textos llegan ya traducidos. */
export const buildLotMenuItems = (status: Product['status'], labels: LotMenuLabels): MenuItem[] => [
    { id: 'detail', label: labels.detail },
    { id: 'stock', label: labels.adjustStock },
    { id: 'price', label: labels.changePrice },
    { id: 'photo', label: labels.changePhoto },
    canDarDeBaja(status)
        ? { id: 'baja', label: labels.darDeBaja, tone: 'destructive', separatorBefore: true }
        : { id: 'reactivar', label: labels.reactivar, tone: 'primary', separatorBefore: true },
];
