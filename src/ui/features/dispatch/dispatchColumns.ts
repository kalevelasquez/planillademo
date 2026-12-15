import { ORDER_STATUS } from '../../../config/constants';
import type { DispatchColumnQueryInput, OrderFilters } from '../../../services/orderService';
import { DISPATCH_COLUMNS, type DispatchColumnId, type DispatchParams } from './dispatchParams';

/** Tarjetas por columna en la primera carga y por cada "+N mas". */
export const DISPATCH_PAGE_SIZE = 10;

/** Ventana de Entregados cuando NO hay rango de fechas. */
export const DELIVERED_WINDOW_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export type DispatchLimits = Record<DispatchColumnId, number>;

export const DEFAULT_DISPATCH_LIMITS: DispatchLimits = {
    'por-preparar': DISPATCH_PAGE_SIZE,
    'en-preparacion': DISPATCH_PAGE_SIZE,
    entregados: DISPATCH_PAGE_SIZE,
};

/**
 * Consulta de una columna. `deliveredSince` (heredado del contrato del servicio) existe solo en
 * Entregados y solo sin rango de fechas (el rango REEMPLAZA la ventana).
 */
export interface DispatchColumnQuery extends DispatchColumnQueryInput<DispatchColumnId> {
    status: string;
}

const COLUMN_STATUS: Record<DispatchColumnId, string> = {
    'por-preparar': ORDER_STATUS.APPROVED,
    'en-preparacion': ORDER_STATUS.IN_PREPARATION,
    entregados: ORDER_STATUS.DELIVERED,
};

/** Reglas puras de las 3 consultas del tablero a partir de los params de URL (sin tocar la red). */
export const buildColumnQueries = (
    params: DispatchParams,
    limits: DispatchLimits,
    now: Date
): DispatchColumnQuery[] => {
    const hasRange = !!(params.desde || params.hasta);
    return DISPATCH_COLUMNS.map(column => {
        const status = COLUMN_STATUS[column];
        const filters: OrderFilters = {
            status,
            dateFrom: params.desde || undefined,
            dateTo: params.hasta || undefined,
            handledBy: params.despachador || undefined,
        };
        if (column === 'entregados') {
            return {
                column, status, filters, limit: limits[column],
                orderBy: 'delivered_at',
                ascending: false,
                deliveredSince: hasRange ? undefined : new Date(now.getTime() - DELIVERED_WINDOW_DAYS * DAY_MS).toISOString(),
            };
        }
        return {
            column, status, filters, limit: limits[column],
            orderBy: 'created_at',
            ascending: params.orden === 'antiguos',
        };
    });
};
