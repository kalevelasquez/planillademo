import { LOW_STOCK_THRESHOLD } from '../config/constants';

/** Stock bajo: disponible estrictamente menor que `LOW_STOCK_THRESHOLD` (39 es bajo, 40 no). */
export const isLowStock = (quantity: number): boolean => quantity < LOW_STOCK_THRESHOLD;
