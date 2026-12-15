import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { Loader2, Plus, Search, ShoppingCart, Upload } from 'lucide-react';
import { useAuthStore } from '../../../store/authStore';
import { useOrderStore } from '../../../store/orderStore';
import { useNavBadgesStore } from '../../../store/navBadgesStore';
import { useDispatcherStore } from '../../../store/dispatcherStore';
import { useToast } from '../../../context/ToastContext';
import { orderService } from '../../../services/orderService';
import type { OrderDTO } from '../../../services/orderService';
import type { Customer } from '../../../services/customerService';
import { useOrderApproval } from '../../../hooks/useCanApproveOrders';
import { useDispatchActions } from '../dispatch/useDispatchActions';
import { exportToExcel, formatOrdersForExcel } from '../../../utils/exportUtils';
import { buildWhatsAppChatUrl } from '../../../utils/whatsappOrderMessage';
import { ROLES } from '../../../config/constants';
import { Button } from '../../components/Button';
import { ConfirmModal } from '../../components/ConfirmModal';
import { PageHeader } from '../../components/PageHeader';
import { Tabs } from '../../components/Tabs';
import { PDFPreviewModal } from '../../components/orders/PDFPreviewModal';
import { WhatsAppShareModal } from './components/WhatsAppShareModal';
import { useWebOrderDecision } from './components/useWebOrderDecision';
import { useOrderActions } from './hooks/useOrderActions';
import { AllOrdersTable } from './list/AllOrdersTable';
import { AssignSellerModal } from './list/AssignSellerModal';
import { BulkActionBar } from './list/BulkActionBar';
import { BulkApproveResultModal } from './list/BulkApproveResultModal';
import { OrderCard } from './list/OrderCard';
import { OrdersFooter } from './list/OrdersFooter';
import { OrdersToolbar } from './list/OrdersToolbar';
import { PendingOrdersTable } from './list/PendingOrdersTable';
import { isSelectableOrder } from './list/ordersTableHelpers';
import { isWebPending } from './webOrderRules';
import {
    ORDER_PAGE_SIZE, parseOrderListParams, serializeOrderListParams,
    type OrderListParams, type OrderTab,
} from './list/orderListParams';
import type { RowActionId } from './list/orderRowActions';
import { useBulkApprove } from './list/useBulkApprove';
import { buildOrderFilters, useOrderListQuery } from './list/useOrderListQuery';
import { useOrderTabCounts } from './list/useOrderTabCounts';
import { useSellerOptions } from './list/useSellerOptions';

const TABS: OrderTab[] = ['por-aprobar', 'borrador', 'aprobado', 'en-preparacion', 'entregado', 'cancelado', 'todos'];
const EMPTY_IDS: ReadonlySet<string> = new Set<string>();
const EPOCH = new Date(0);

/** Estado de UI por consulta: se ignora cuando `key` ya no es la consulta vigente (cambio de tab/filtro/pagina). */
interface Keyed<T> { key: string; value: T }

export const OrderListView: React.FC<{
    onResumeDraft?: (customer: Customer) => void;
    onViewDetail?: (order: OrderDTO) => void;
}> = ({ onResumeDraft, onViewDetail }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { showToast } = useToast();
    const { profile } = useAuthStore();
    const { canApprove, canDispatch, canDispatchEdit, isLoading: approvalLoading } = useOrderApproval();
    const [searchParams, setSearchParams] = useSearchParams();

    const tenantId = profile?.tenant_id ?? '';
    const userRoles = useMemo(() => Array.from(new Set([
        ...(Array.isArray(profile?.roles) ? profile.roles : (profile?.roles ? [profile.roles] : [])),
        ...(Array.isArray(profile?.role) ? profile.role : (profile?.role ? [profile.role] : [])),
    ].map(r => String(r).toLowerCase().trim()).filter(Boolean))), [profile?.roles, profile?.role]);
    const canCancel = userRoles.includes(ROLES.ADMIN) || userRoles.includes(ROLES.SUPERVISOR);

    // ── URL como unica fuente de verdad ─────────────────────────────
    const params = parseOrderListParams(searchParams);
    const tab: OrderTab = params.tab ?? (canApprove ? 'por-aprobar' : 'todos');
    const updateParams = useCallback((patch: Partial<OrderListParams>) => {
        setSearchParams(serializeOrderListParams({ ...parseOrderListParams(searchParams), ...patch }));
    }, [searchParams, setSearchParams]);

    // ── Datos ───────────────────────────────────────────────────────
    const list = useOrderListQuery({ tenantId, tab, params, enabled: !approvalLoading });
    const { counts, refresh: refreshCounts } = useOrderTabCounts(tenantId);
    const { sellers, assignableSellers } = useSellerOptions(tenantId);
    const refreshBadges = useNavBadgesStore(s => s.refresh);

    const { refetch } = list;
    const refreshAll = useCallback(async () => {
        await Promise.all([
            refetch(),
            refreshCounts(),
            refreshBadges({ tenantId, canPedidos: true, canDespacho: canDispatch }),
        ]);
    }, [refetch, refreshCounts, refreshBadges, tenantId, canDispatch]);

    // ── Seleccion y expansion (por consulta) ────────────────────────
    const [selection, setSelection] = useState<Keyed<ReadonlySet<string>>>({ key: '', value: EMPTY_IDS });
    const [expansion, setExpansion] = useState<Keyed<string | null>>({ key: '', value: null });
    const [sharingOrder, setSharingOrder] = useState<OrderDTO | null>(null);
    const [isExporting, setIsExporting] = useState(false);
    /** Pedidos del modal "Asignar vendedor" (fila o seleccion masiva); vacio = cerrado. Independiente de la seleccion. */
    const [assignTarget, setAssignTarget] = useState<OrderDTO[]>([]);

    const selectableIds = useMemo(
        () => list.data.filter(o => isSelectableOrder(o, canApprove)).map(o => o.id),
        [list.data, canApprove]
    );
    const rawSelected = selection.key === list.queryKey ? selection.value : EMPTY_IDS;
    const selectedOrders = list.data.filter(o => rawSelected.has(o.id) && isSelectableOrder(o, canApprove));
    /** Aprobar solo aplica a web Pending: el resto de lo seleccionado (R2b) se usa para asignar vendedor. */
    const approvableOrders = selectedOrders.filter(isWebPending);
    const selectedIds: ReadonlySet<string> = useMemo(() => new Set(selectedOrders.map(o => o.id)), [selectedOrders]);
    const expandedId = expansion.key === list.queryKey ? expansion.value : null;

    const onToggleSelect = (id: string) => setSelection(prev => {
        const next = new Set(prev.key === list.queryKey ? prev.value : EMPTY_IDS);
        if (next.has(id)) next.delete(id); else next.add(id);
        return { key: list.queryKey, value: next };
    });
    const onToggleAll = (select: boolean) =>
        setSelection({ key: list.queryKey, value: select ? new Set(selectableIds) : EMPTY_IDS });
    const onToggleExpand = (id: string) =>
        setExpansion(prev => ({ key: list.queryKey, value: prev.key === list.queryKey && prev.value === id ? null : id }));

    // ── Acciones ────────────────────────────────────────────────────
    const {
        fetchingDetailId, isSendingWhatsAppId, pdfState, pdfBlobUrl, pdfOrderNum, pdfCustomerName,
        handleViewOrder, handleWhatsAppSend, handleClosePDF, handleDeleteOrder, handleCancelOrder,
        handleResendBodega, handleDuplicateOrder, confirmModal, closeConfirmModal,
    } = useOrderActions();
    const { dispatchers, fetchDispatchers } = useDispatcherStore();
    React.useEffect(() => { if (tenantId) fetchDispatchers(tenantId); }, [tenantId, fetchDispatchers]);

    // R3b: el servidor valida la transicion; stale (WA001) refresca la lista y los errores salen por i18n (no err.message).
    const { handleStartPreparation } = useDispatchActions({ onStale: refreshAll });

    const decision = useWebOrderDecision(() => { void refreshAll(); });

    const bulk = useBulkApprove({
        onFinished: async () => {
            setSelection({ key: list.queryKey, value: EMPTY_IDS });
            await refreshAll();
        },
    });

    const handleResumeDraft = (order: OrderDTO) => {
        if (!order.customers || !order.customer_id) return;
        useOrderStore.getState().prepareResumeDraft(order);
        if (onResumeDraft) {
            onResumeDraft({
                id: order.customer_id,
                business_name: order.customers.business_name,
                contact_name: order.customers.contact_name ?? null,
                phone: order.customers.phone ?? null,
            } as Customer);
        } else {
            navigate('/catalogo');
        }
    };

    const onAction = (action: RowActionId, order: OrderDTO) => {
        const done = () => { void refreshAll(); };
        switch (action) {
            case 'approve': return decision.requestApprove({ id: order.id, orderNumber: order.order_number });
            case 'reject': return decision.requestReject({ id: order.id, orderNumber: order.order_number });
            case 'viewDetail':
                return onViewDetail ? onViewDetail(order) : navigate(`/pedidos/${order.id}`);
            case 'contactWhatsApp':
                if (order.customers?.phone) window.open(buildWhatsAppChatUrl(order.customers.phone), '_blank', 'noopener');
                else showToast(t('common.phone_unavailable'), 'error');
                return;
            case 'finalize': return handleResumeDraft(order);
            case 'duplicate': return void handleDuplicateOrder(order, onResumeDraft);
            case 'delete': return void handleDeleteOrder(order.id, done);
            case 'startPreparation':
                return void handleStartPreparation(order.id).then(ok => { if (ok) done(); });
            case 'assignSeller': return setAssignTarget([order]);
            case 'sendWhatsApp': return setSharingOrder(order);
            case 'viewPdf': return void handleViewOrder(order);
            case 'viewDispatch': return navigate(`/despacho?pedido=${encodeURIComponent(order.id)}`);
            case 'cancel': return void handleCancelOrder(order.id, done);
        }
    };

    const handleExport = async () => {
        if (!tenantId) return;
        setIsExporting(true);
        try {
            const all = await orderService.getAllOrders(tenantId, params.q, { ...buildOrderFilters(tab, params), withItems: false });
            if (all.length === 0) {
                showToast(t('orders.list.empty.filters'), 'error');
                return;
            }
            exportToExcel(formatOrdersForExcel(all), `pedidos_teknergy_${new Date().toISOString().split('T')[0]}`);
            void import('../../../services/auditService').then(({ auditService }) => auditService.logAction('EXPORT', 'orders_excel'));
        } catch {
            showToast(t('common.unknown_error'), 'error');
        } finally {
            setIsExporting(false);
        }
    };

    // ── Render ──────────────────────────────────────────────────────
    const hasFilters = !!(params.q || params.canal !== 'todos' || params.desde || params.hasta || params.vendedor || params.customerId);
    const loading = approvalLoading || list.isLoading;
    const barVisible = selectedOrders.length > 0 || bulk.isRunning;
    const now = list.fetchedAt ?? EPOCH;
    const isPendingTab = tab === 'por-aprobar';

    const tableProps = {
        orders: list.data, now, canApprove, canCancel, canDispatch, canDispatchEdit,
        selectedIds, onToggleSelect, onToggleAll, expandedId, onToggleExpand, onAction,
    };

    const emptyText = hasFilters ? t('orders.list.empty.filters') : isPendingTab ? t('orders.list.empty.porAprobar') : t('orders.list.empty.default');

    return (
        <div data-testid="orders-list-root" className={`mx-auto mt-md flex w-full max-w-7xl animate-in fade-in flex-col gap-4 px-4 duration-300 sm:px-6 lg:px-8 md:pb-0 ${barVisible ? 'pb-40' : 'pb-24'}`}>
            <PageHeader
                eyebrow={t('orders.list.eyebrow')}
                title={t('orders.list.title')}
                className="mb-0 pb-4"
                actions={
                    <>
                        {canCancel && (
                            <Button variant="secondary" size="sm" onClick={handleExport} disabled={isExporting || list.data.length === 0}>
                                {isExporting ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} aria-hidden="true" />}
                                <span className="ml-1.5">{t('orders.list.export')}</span>
                            </Button>
                        )}
                        <Button size="sm" onClick={() => navigate('/clientes')}>
                            <Plus size={16} aria-hidden="true" />
                            <span className="ml-1.5">{t('orders.list.newOrder')}</span>
                        </Button>
                    </>
                }
            />

            <Tabs
                ariaLabel={t('orders.list.title')}
                value={tab}
                onChange={key => updateParams({ tab: key as OrderTab, page: 1 })}
                items={TABS.map(key => ({ key, label: t(`orders.list.tabs.${key}` as ParseKeys), count: counts?.[key] }))}
            />

            <OrdersToolbar
                params={{ ...params, tab }}
                sellers={sellers}
                onChange={updateParams}
                onClear={() => updateParams({ q: '', canal: 'todos', desde: '', hasta: '', vendedor: '', customerId: '', page: 1 })}
            />

            {loading ? (
                <div role="status" className="flex items-center justify-center gap-3 rounded-lg border border-border bg-white p-10 text-text-secondary">
                    <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                    <span>{t('common.loading')}</span>
                </div>
            ) : list.error ? (
                <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-error/20 bg-error/10 p-3 text-sm font-medium text-error">
                    <span>{t('orders.list.error.title')}</span>
                    <Button variant="secondary" size="sm" onClick={() => { void refetch(); }}>{t('common.retry')}</Button>
                </div>
            ) : list.data.length === 0 ? (
                <div className="flex min-h-[16rem] flex-col items-center justify-center gap-2 rounded-lg border border-border bg-white p-8 text-center">
                    {hasFilters
                        ? <Search size={28} className="text-text-secondary/50" aria-hidden="true" />
                        : <ShoppingCart size={28} className="text-text-secondary/50" aria-hidden="true" />}
                    <h3 className="text-base font-semibold text-heading">{t('orders.list.empty.title')}</h3>
                    <p className="max-w-[20rem] text-sm text-text-secondary">{emptyText}</p>
                </div>
            ) : (
                <>
                    <div className="hidden md:block">
                        {isPendingTab ? <PendingOrdersTable {...tableProps} /> : <AllOrdersTable {...tableProps} />}
                    </div>
                    <div className="flex flex-col gap-3 md:hidden">
                        {list.data.map(order => (
                            <OrderCard
                                key={order.id}
                                order={order}
                                now={now}
                                variant={isPendingTab ? 'pending' : 'all'}
                                canApprove={canApprove}
                                canCancel={canCancel}
                                canDispatch={canDispatch}
                                canDispatchEdit={canDispatchEdit}
                                selected={selectedIds.has(order.id)}
                                expanded={expandedId === order.id}
                                onToggleSelect={onToggleSelect}
                                onToggleExpand={onToggleExpand}
                                onAction={onAction}
                            />
                        ))}
                    </div>
                    <OrdersFooter page={params.page} total={list.count} pageSize={ORDER_PAGE_SIZE} onPageChange={page => updateParams({ page })} />
                </>
            )}

            {canApprove && (
                <BulkActionBar
                    count={selectedOrders.length}
                    isRunning={bulk.isRunning}
                    progress={bulk.progress}
                    onAbort={bulk.abort}
                    onClear={() => setSelection({ key: list.queryKey, value: EMPTY_IDS })}
                    actions={[{
                        id: 'assignSeller',
                        label: t('orders.list.actions.assignSeller'),
                        variant: 'secondary',
                        onClick: () => setAssignTarget(selectedOrders),
                    }, {
                        id: 'approve',
                        label: t('orders.list.bulk.approve'),
                        disabled: approvableOrders.length === 0,
                        onClick: () => { void bulk.run(approvableOrders.map(o => ({
                            id: o.id, order_number: o.order_number, created_at: o.created_at, origin: o.origin,
                        }))); },
                    }]}
                />
            )}
            <BulkApproveResultModal result={bulk.result} onClose={bulk.dismissResult} />
            <AssignSellerModal
                orders={assignTarget}
                sellers={assignableSellers}
                onClose={() => setAssignTarget([])}
                onFinished={async () => {
                    setSelection({ key: list.queryKey, value: EMPTY_IDS });
                    await refreshAll();
                }}
            />

            {decision.modal}

            {pdfState === 'previewing' && pdfBlobUrl && (
                <PDFPreviewModal
                    blobUrl={pdfBlobUrl}
                    orderNumber={pdfOrderNum || ''}
                    customerName={pdfCustomerName || undefined}
                    onClose={handleClosePDF}
                />
            )}

            {sharingOrder && (
                <WhatsAppShareModal
                    isOpen={!!sharingOrder}
                    onClose={() => setSharingOrder(null)}
                    order={sharingOrder}
                    dispatchers={dispatchers}
                    onSendToClient={async (o) => { await handleWhatsAppSend(o); setSharingOrder(null); }}
                    onSendToBodega={async (o, phone) => { await handleResendBodega(o, phone); setSharingOrder(null); }}
                    isLoading={!!isSendingWhatsAppId}
                />
            )}

            <ConfirmModal
                isOpen={confirmModal.isOpen}
                onClose={closeConfirmModal}
                onConfirm={confirmModal.onConfirm}
                title={confirmModal.title}
                message={confirmModal.message}
                confirmLabel={confirmModal.confirmLabel}
                variant={confirmModal.variant}
                Icon={confirmModal.Icon}
                isLoading={fetchingDetailId !== null}
            />
        </div>
    );
};
