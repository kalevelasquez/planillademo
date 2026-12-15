import { productService, type OldestLotRow } from '../../../../services/productService';
import { useHomeQuery, type HomeQueryResult } from './useHomeQuery';

/** Cuantos lotes lista "Vender primero". */
export const SELL_FIRST_LIMIT = 4;

const fetchOldestLots = (): Promise<OldestLotRow[]> => productService.getOldestLots(SELL_FIRST_LIMIT);

/** "Vender primero": los lotes en vigor con stock y `entry_date` mas antigua (solo con `inventario.can_view`). */
export function useSellFirst({ enabled, tick }: { enabled: boolean; tick: number }): HomeQueryResult<OldestLotRow[]> {
    return useHomeQuery(fetchOldestLots, { enabled, tick });
}
