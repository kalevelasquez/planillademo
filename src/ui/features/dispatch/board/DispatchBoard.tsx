import React from 'react';
import type { OrderDTO } from '../../../../services/orderService';
import type { DispatchActionId } from '../dispatchActions';
import { DISPATCH_COLUMNS, type DispatchColumnId } from '../dispatchParams';
import type { DispatchColumns } from '../useDispatchBoard';
import { DispatchColumn } from './DispatchColumn';

export interface DispatchBoardProps {
    columns: DispatchColumns;
    /** Carga inicial: esqueletos en las 3 columnas. */
    isLoading: boolean;
    /** "+N mas" / reintento en curso, por columna. */
    loadingColumns: Record<DispatchColumnId, boolean>;
    isFiltered: boolean;
    hasDateRange: boolean;
    selectedId: string;
    canDispatch: boolean;
    canCancel: boolean;
    onOpen: (order: OrderDTO) => void;
    onAction: (action: DispatchActionId, order: OrderDTO) => void;
    onLoadMore: (column: DispatchColumnId) => void;
    onRetry: (column: DispatchColumnId) => void;
    menuPresentation?: 'popover' | 'sheet';
    /** Mobile (<lg): solo esta columna se muestra; en lg+ se ven las 3. Sin valor = todas visibles. */
    activeTab?: DispatchColumnId;
}

/** Las 3 columnas del tablero (Cancelled nunca se renderiza). Presentacional: sin datos ni efectos. */
export const DispatchBoard: React.FC<DispatchBoardProps> = ({ columns, isLoading, loadingColumns, activeTab, ...rest }) => (
    <div className="grid grid-cols-1 items-start gap-md lg:grid-cols-3">
        {DISPATCH_COLUMNS.map(id => (
            <DispatchColumn
                key={id}
                column={id}
                orders={columns[id].data}
                count={columns[id].count}
                error={columns[id].error}
                isLoading={isLoading}
                isLoadingMore={loadingColumns[id]}
                className={activeTab && activeTab !== id ? 'hidden lg:flex' : 'flex'}
                {...rest}
            />
        ))}
    </div>
);
