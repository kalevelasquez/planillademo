import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Package } from 'lucide-react';
import { ORDER_STATUS } from '../../../config/constants';
import { useToast } from '../../../context/ToastContext';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { useOrderApproval } from '../../../hooks/useCanApproveOrders';
import { supabase } from '../../../services/authService';
import type { OrderDTO } from '../../../services/orderService';
import { useAuthStore } from '../../../store/authStore';
import { useNavBadgesStore } from '../../../store/navBadgesStore';
import { ConfirmModal } from '../../components/ConfirmModal';
import { PageHeader } from '../../components/PageHeader';
import { PDFPreviewModal } from '../../components/orders/PDFPreviewModal';
import { Tabs } from '../../components/Tabs';
import { useOrderActions } from '../orders/hooks/useOrderActions';
import { DispatchBoard } from './board/DispatchBoard';
import { DispatchToolbar } from './board/DispatchToolbar';
import type { DispatchActionId } from './dispatchActions';
import {
    DISPATCH_COLUMNS, parseDispatchParams, serializeDispatchParams, type DispatchColumnId, type DispatchParams,
} from './dispatchParams';
import { DispatchPanel } from './panel/DispatchPanel';
import { useDispatchActions } from './useDispatchActions';
import { useDispatchBoard } from './useDispatchBoard';
import { useDispatcherOptions } from './useDispatcherOptions';
import { useDispatchSelectedOrder } from './useDispatchSelectedOrder';

type ConfirmKind = 'start' | 'deliver' | 'cancel';

const TAB_LABEL_KEYS = {
    'por-preparar': 'dispatch.board.porPreparar.title',
    'en-preparacion': 'dispatch.board.enPreparacion.title',
    entregados: 'dispatch.board.entregados.title',
} as const;

/**
 * Despacho (R3a): contenedor delgado. Es dueno de la URL (`useSearchParams` -> `parseDispatchParams`), de los hooks
 * de datos, de los modales de confirmacion, del visor PDF y del canal realtime; tablero y panel son presentacionales.
 */
export const DispatcherDashboard: React.FC = () => {
    const { t } = useTranslation();
    const { profile } = useAuthStore();
    const { showToast } = useToast();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();

    const tenantId = profile?.tenant_id ?? '';
    const latestSearch = useRef(searchParams);
    useEffect(() => { latestSearch.current = searchParams; }, [searchParams]);
    const params = useMemo(() => parseDispatchParams(searchParams), [searchParams]);
    const hasRange = !!(params.desde || params.hasta);
    const isFiltered = !!(params.q || params.despachador || hasRange);

    /**
     * Parche funcional sobre la URL ACTUAL (no sobre `params` del render): el temporizador de la busqueda
     * puede disparar con un cierre viejo y no debe pisar cambios concurrentes (W5). `q` y cerrar el panel
     * usan `replace` (no ensucian el historial); abrir panel / cambiar otros filtros hacen push (W7).
     */
    const patch = (next: Partial<DispatchParams>) => {
        const replace = 'q' in next || next.pedido === '';
        // OJO: el `prev` del updater funcional de react-router es el de ESTE render (no se encola como
        // setState de React); por eso se lee la URL mas reciente desde una ref.
        setSearchParams(
            serializeDispatchParams({ ...parseDispatchParams(latestSearch.current), ...next }),
            { replace }
        );
    };

    /** Quita `pedido` conservando el resto de parametros (replace: no ensucia el historial). */
    const removePedido = useCallback(() => {
        setSearchParams(prev => {
            const next = new URLSearchParams(prev);
            next.delete('pedido');
            return next;
        }, { replace: true });
    }, [setSearchParams]);

    const board = useDispatchBoard({ tenantId, params, enabled: !!tenantId });
    const { options: dispatcherOptions } = useDispatcherOptions(tenantId);

    const boardOrders = useMemo(
        () => DISPATCH_COLUMNS.flatMap(id => board.columns[id].data),
        [board.columns]
    );
    const selected = useDispatchSelectedOrder({
        tenantId,
        pedido: params.pedido,
        boardOrders,
        boardReady: !board.isLoading,
        boardStamp: board.fetchedAt?.getTime() ?? 0,
        removePedido,
    });

    // Permisos del servidor (matriz): editar = preparar/entregar, borrar = cancelar, approve = asignar despachador.
    const { canApprove, canDispatchEdit: canDispatch, canDispatchCancel: canCancel } = useOrderApproval();

    // Se awaitean dentro de las acciones: el tablero ya esta fresco cuando se libera el estado "procesando".
    const {
        isProcessingId, handleStartPreparation, handleCompleteDelivery, handleCancelOrder, handleAssignDispatcher,
    } = useDispatchActions({
        onStale: board.refetch,
        onAssigned: board.refetch,
    });
    const [assigningId, setAssigningId] = useState<string | null>(null);
    const { pdfState, pdfBlobUrl, pdfOrderNum, pdfCustomerName, handleViewOrder, handleClosePDF } = useOrderActions();

    const isMobile = useMediaQuery('(max-width: 767px)');
    const [confirm, setConfirm] = useState<{ kind: ConfirmKind; order: OrderDTO } | null>(null);
    const [refreshingId, setRefreshingId] = useState<string | null>(null);

    const handleAction = (action: DispatchActionId, order: OrderDTO) => {
        switch (action) {
            case 'startPreparation': setConfirm({ kind: 'start', order }); break;
            case 'confirmDelivery': setConfirm({ kind: 'deliver', order }); break;
            case 'cancel': setConfirm({ kind: 'cancel', order }); break;
            case 'viewDetail': navigate(`/despacho/${order.id}`); break;
            case 'viewPdf': void handleViewOrder(order); break;
        }
    };

    const handleAssign = async (order: OrderDTO, dispatcherId: string | null) => {
        setAssigningId(order.id);
        try {
            await handleAssignDispatcher(order.id, dispatcherId);
        } finally {
            setAssigningId(null);
        }
    };

    const runConfirmed = async () => {
        if (!confirm) return;
        const { kind, order } = confirm;
        let ok = false;
        if (kind === 'start') {
            ok = await handleStartPreparation(order.id);
        } else if (kind === 'deliver') {
            ok = await handleCompleteDelivery(order.id);
        } else {
            ok = await handleCancelOrder(order.id);
        }
        setConfirm(null);
        if (!ok) return;
        void useNavBadgesStore.getState().refetch();
        if (kind === 'cancel' && params.pedido === order.id) removePedido();
        // W6: el boton primario del panel sigue deshabilitado hasta que el tablero refleje el nuevo estado.
        setRefreshingId(order.id);
        try {
            await board.refetch();
        } finally {
            setRefreshingId(null);
        }
    };

    // Realtime: UN canal por tenant. Los callbacks se leen por ref para que el efecto dependa solo de tenantId.
    const live = useRef({ refetch: board.refetch, t, showToast, pedido: params.pedido, removePedido });
    useEffect(() => {
        live.current = { refetch: board.refetch, t, showToast, pedido: params.pedido, removePedido };
    });
    useEffect(() => {
        if (!tenantId) return;
        const channel = supabase
            .channel('dispatch-updates')
            .on(
                'postgres_changes',
                { event: 'UPDATE', schema: 'public', table: 'orders', filter: `status=eq.${ORDER_STATUS.CANCELLED}` },
                payload => {
                    const cancelled = payload.new as Pick<OrderDTO, 'id' | 'order_number'> & { tenant_id?: string };
                    // S3: el filtro de Realtime es solo por estado; un evento de otro tenant no es nuestro.
                    if (cancelled.tenant_id !== tenantId) return;
                    const { refetch, t: tr, showToast: toast, pedido, removePedido: closePanel } = live.current;
                    toast(tr('dispatch.realtime.cancelled', { folio: cancelled.order_number }), 'warning');
                    void refetch();
                    void useNavBadgesStore.getState().refetch();
                    if (pedido && cancelled.id === pedido) closePanel();
                }
            )
            .subscribe();
        return () => { supabase.removeChannel(channel); };
    }, [tenantId]);

    const confirmCopy = confirm && {
        start: {
            title: t('dispatch.modal_start_prep_title', { folio: confirm.order.order_number }),
            message: t('dispatch.confirm.startMessage'),
            variant: 'primary' as const,
        },
        deliver: {
            title: t('dispatch.modal_deliver_title', { folio: confirm.order.order_number }),
            message: t('dispatch.confirm.deliverMessage'),
            variant: 'success' as const,
        },
        cancel: {
            title: t('dispatch.actions.cancel'),
            message: t('dispatch.confirm.cancelMessage', { folio: confirm.order.order_number }),
            variant: 'danger' as const,
        },
    }[confirm.kind];

    const tabItems = DISPATCH_COLUMNS.map((id: DispatchColumnId) => ({
        key: id,
        label: t(TAB_LABEL_KEYS[id]),
        count: board.columns[id].count,
    }));

    return (
        <div className="mx-auto mt-md flex w-full max-w-7xl flex-col gap-lg px-4 pb-24 animate-in fade-in duration-300 sm:px-6 md:pb-0 lg:px-8">
            <PageHeader
                eyebrow={t('dispatch.board.eyebrow')}
                title={t('dispatch.board.title')}
                description={t('dispatch.board.subtitle')}
            />

            <DispatchToolbar
                q={params.q}
                despachador={params.despachador}
                desde={params.desde}
                hasta={params.hasta}
                orden={params.orden}
                dispatcherOptions={dispatcherOptions}
                onChange={patch}
            />

            <div className="lg:hidden">
                <Tabs
                    items={tabItems}
                    value={params.tab}
                    onChange={key => patch({ tab: key as DispatchColumnId })}
                    ariaLabel={t('dispatch.board.tabsLabel')}
                />
            </div>

            <DispatchBoard
                columns={board.columns}
                isLoading={board.isLoading}
                loadingColumns={board.loadingColumns}
                isFiltered={isFiltered}
                hasDateRange={hasRange}
                selectedId={params.pedido}
                canDispatch={canDispatch}
                canCancel={canCancel}
                activeTab={params.tab}
                menuPresentation={isMobile ? 'sheet' : 'popover'}
                onOpen={order => patch({ pedido: order.id })}
                onAction={handleAction}
                onLoadMore={board.loadMore}
                onRetry={board.retry}
            />

            {selected.order && (
                <DispatchPanel
                    order={selected.order}
                    canDispatch={canDispatch}
                    canCancel={canCancel}
                    canAssign={canApprove}
                    dispatcherOptions={dispatcherOptions}
                    isAssigning={assigningId === selected.order.id}
                    isProcessing={isProcessingId === selected.order.id || refreshingId === selected.order.id}
                    onAction={handleAction}
                    onAssignDispatcher={(order, dispatcherId) => { void handleAssign(order, dispatcherId); }}
                    onClose={() => patch({ pedido: '' })}
                />
            )}

            <ConfirmModal
                isOpen={confirm !== null}
                onClose={() => setConfirm(null)}
                onConfirm={() => { void runConfirmed(); }}
                title={confirmCopy?.title ?? ''}
                message={confirmCopy?.message ?? ''}
                confirmLabel={t('common.yes')}
                cancelLabel={t('common.cancel')}
                variant={confirmCopy?.variant ?? 'primary'}
                Icon={Package}
                isLoading={isProcessingId !== null}
            />

            {pdfState === 'previewing' && pdfBlobUrl && (
                <PDFPreviewModal
                    blobUrl={pdfBlobUrl}
                    orderNumber={pdfOrderNum || 'PDF'}
                    customerName={pdfCustomerName || undefined}
                    onClose={handleClosePDF}
                />
            )}
        </div>
    );
};
