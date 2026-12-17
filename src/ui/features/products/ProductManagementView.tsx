import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FileSpreadsheet, PackagePlus } from 'lucide-react';
import { useAuthStore } from '../../../store/authStore';
import { useToast } from '../../../context/ToastContext';
import { productService } from '../../../services/productService';
import type { Product } from '../../../services/productService';
import { exportQuarantineToExcel, exportToExcel } from '../../../utils/exportUtils';
import { QuarantineEditModal } from './components/QuarantineEditModal';
import { QuarantineTable } from './components/QuarantineTable';
import { QuarantineCards } from './components/QuarantineCards';
import { ProductHistoryModal } from './components/ProductHistoryModal';
import { AddProductModal } from './components/AddProductModal';
import { useQuarantine } from './hooks/useQuarantine';
import { Button } from '../../components/Button';
import { Banner } from '../../components/Banner';
import { PageHeader } from '../../components/PageHeader';
import { Tabs, type TabItem } from '../../components/Tabs';
import { EXCEL_HEADERS } from '../../../config/constants';
import { useInventoryImport } from './useInventoryImport';
import {
    parseProductListParams, serializeProductListParams, toLegacyTab, PRODUCT_PAGE_SIZE, PRODUCT_TABS, PRODUCT_CAT_DADOS_DE_BAJA,
    type ProductListParams, type ProductTab,
} from './list/productListParams';
import { useProductListQuery } from './list/useProductListQuery';
import { useInventorySummary } from './list/useInventorySummary';
import { daysInStorage } from './list/inventorySummary';
import { applyGroupImage, applyGroupUnit, canDarDeBaja, toggleTargetStatus } from './list/lotRules';
import type { SaleUnit } from '../../../config/saleUnits';
import { ProductUnitModal } from './list/ProductUnitModal';
import { InventoryKpis } from './list/InventoryKpis';
import { CategoryChips } from './list/CategoryChips';
import { InventoryToolbar } from './list/InventoryToolbar';
import { InventoryList } from './list/InventoryList';
import { ImportExportMenu } from './list/ImportExportMenu';
import { ImportSummaryModal, type ImportSummary } from './list/ImportSummaryModal';
import { TemplateModal } from './list/TemplateModal';
import { ImportHistoryPanel } from './list/ImportHistoryPanel';
import { downloadInventoryTemplate } from './list/inventoryTemplate';
import type { LotAction } from './list/lotMenu';
import { AdjustLotModal, type AdjustLotMode } from './list/AdjustLotModal';
import { ProductPhotoModal } from './list/ProductPhotoModal';
import { ConfirmModal } from '../../components/ConfirmModal';

const MAX_IMPORT_SIZE_MB = 10;

/**
 * Productos (R4a): contenedor delgado. Es dueno de la URL (`useSearchParams` -> `parseProductListParams`), de los
 * hooks de datos (lista paginada + resumen global), de los handlers de importar/exportar y de los modales;
 * KPIs, chips, toolbar, tabla/tarjetas y modales de importacion son presentacionales.
 */
export const ProductManagementView: React.FC = () => {
    const { t } = useTranslation();
    const { profile, permissions } = useAuthStore();
    const { showToast } = useToast();
    const inventoryPermission = permissions.find(p => p.resource === 'inventario');
    const canAddProduct = inventoryPermission?.can_create ?? false;
    const canEditInventory = inventoryPermission?.can_edit ?? false;
    const tenantId = profile?.tenant_id ?? '';

    // ── Estado en la URL ────────────────────────────────────────────────────────────────
    const [searchParams, setSearchParams] = useSearchParams();
    const latestSearch = useRef(searchParams);
    useEffect(() => { latestSearch.current = searchParams; }, [searchParams]);
    const params = useMemo(() => parseProductListParams(searchParams), [searchParams]);

    /**
     * Parche funcional sobre la URL ACTUAL (no sobre `params` del render): el `prev` de react-router es el de
     * ESTE render, asi que se fusiona sobre una ref con la URL mas reciente (y se actualiza al instante para que
     * dos parches seguidos no se pisen). `q` hace replace (no ensucia el historial).
     */
    const updateParams = useCallback((patch: Partial<ProductListParams>, opts?: { replace?: boolean }) => {
        const next = serializeProductListParams({ ...parseProductListParams(latestSearch.current), ...patch });
        latestSearch.current = next;
        setSearchParams(next, { replace: opts?.replace ?? 'q' in patch });
    }, [setSearchParams]);

    const [today] = useState(() => new Date());

    // ── Datos ───────────────────────────────────────────────────────────────────────────
    const summary = useInventorySummary({ tenantId });
    /** Resumen cargando o fallido: KPIs y conteos de chips muestran un guion (nunca 0 como si fuera dato real). */
    const summaryUnavailable = summary.isLoading || summary.error != null;

    /** `cat` con forma de uuid pero que no es una categoria conocida (ya cargadas) cae a Todos; asi no se filtra por un id fantasma. */
    const catIsCategory = params.cat !== '' && params.cat !== PRODUCT_CAT_DADOS_DE_BAJA;
    const catUnknown = catIsCategory && !summaryUnavailable && !summary.categories.some(c => c.id === params.cat);
    const listParams = useMemo<ProductListParams>(() => (catUnknown ? { ...params, cat: '' } : params), [params, catUnknown]);

    const list = useProductListQuery({ tenantId, params: listParams });

    // Pagina fuera de rango (URL vieja / ?page=99 / se vaciaron lotes): ajusta a la ultima pagina con replace.
    const lastPage = Math.max(1, Math.ceil(list.count / PRODUCT_PAGE_SIZE));
    const listSettled = params.tab === 'inventario' && !!tenantId && !list.isLoading && list.error == null;
    useEffect(() => {
        if (listSettled && params.page > lastPage) updateParams({ page: lastPage }, { replace: true });
    }, [listSettled, params.page, lastPage, updateParams]);

    const [isAddProductModalOpen, setIsAddProductModalOpen] = useState(false);
    const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
    const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
    const [selectedHistoryProduct, setSelectedHistoryProduct] = useState<Product | null>(null);
    const [adjusting, setAdjusting] = useState<{ product: Product; mode: AdjustLotMode } | null>(null);
    const [photoProduct, setPhotoProduct] = useState<Product | null>(null);
    const [unitProduct, setUnitProduct] = useState<Product | null>(null);
    const [pendingToggle, setPendingToggle] = useState<Product | null>(null);
    const [isExportingInventory, setIsExportingInventory] = useState(false);
    const { processImport, isImporting, importProgress } = useInventoryImport();

    const reloadAfterChange = useCallback(() => {
        void list.refetch();
        void summary.refetch();
    }, [list, summary]);

    const {
        quarantineItems,
        quarantineEdits,
        quarantineFieldErrors,
        isPromoting,
        editingQuarantineId,
        setEditingQuarantineId,
        isQuarantineLoading,
        quarantineDBCount,
        handleQuarantineEdit,
        handlePromote,
        injectQuarantineItems,
    } = useQuarantine({
        tenantId: profile?.tenant_id,
        activeTab: toLegacyTab(params.tab),
        showToast,
        onPromoteSuccess: () => { reloadAfterChange(); void loadInventoryCounts(); }, // refresca el inventario al promover
    });

    /** Si la vista acaba de montar, llena la alerta de cuarentena desde la BD para que no desaparezca al refrescar. */
    const loadInventoryCounts = async () => {
        if (!tenantId) return;
        try {
            const stats = await productService.getInventoryStats(tenantId);
            if (stats.latestQuarantineData && quarantineItems.length === 0) {
                injectQuarantineItems(stats.latestQuarantineData);
            }
        } catch (error) {
            console.error('Error fetching inventory stats', error);
        }
    };

    useEffect(() => {
        void loadInventoryCounts();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar / cambiar de tenant (igual que antes)
    }, [tenantId]);

    /** Tras importar o agregar un lote: vuelve a la pagina 1 (si ya esta ahi, recarga) y refresca resumen y cuarentena. */
    const reloadFromFirstPage = () => {
        if (params.page !== 1) updateParams({ page: 1 });
        else void list.refetch();
        void summary.refetch();
        void loadInventoryCounts();
    };

    // ── Importar / exportar / plantilla ─────────────────────────────────────────────────
    const handleDownloadTemplate = async () => {
        await downloadInventoryTemplate();
        setIsTemplateModalOpen(false);
    };

    const handleExportInventory = async () => {
        if (!tenantId) return;
        setIsExportingInventory(true);
        try {
            // Todos los productos para exportar (maneja paginacion interna para >1000 items)
            const data = await productService.getAllProductsForExport(['active', 'incomplete', 'unavailable']);

            if (data.length === 0) {
                showToast(t('products.no_products_export'), 'info');
                return;
            }

            const exportToday = new Date();
            const exportData = data.map(p => {
                const days = daysInStorage(p.entry_date, exportToday);
                return {
                    [EXCEL_HEADERS.PRODUCTO]: p.name,
                    [EXCEL_HEADERS.CATEGORIA]: p.category,
                    [EXCEL_HEADERS.MARCA]: p.brand,
                    [EXCEL_HEADERS.CALIBRE]: p.caliber,
                    [EXCEL_HEADERS.CALIDAD]: p.quality,
                    [EXCEL_HEADERS.EMBARQUE]: p.shipment_number,
                    [EXCEL_HEADERS.INGRESO]: p.entry_date || 'N/A',
                    [EXCEL_HEADERS.DIAS_EN_BODEGA]: days === null ? t('common.not_available') : t('products.days_label', { count: days }),
                    [EXCEL_HEADERS.INVENTARIO]: p.available_quantity,
                    [EXCEL_HEADERS.PRECIO]: p.price,
                    'SKU': p.sku_sintetico || ''
                };
            });

            const fileName = `Inventario_Completo_${new Date().toISOString().split('T')[0]}`;
            await exportToExcel(exportData, fileName, 'Inventario');

            showToast(t('products.export_success'), 'success');

            import('../../../services/auditService').then(({ auditService }) => {
                auditService.logAction('EXPORT', 'inventory_excel');
            });
        } catch (err) {
            console.error('Error exporting inventory:', err);
            showToast(t('products.export_error'), 'error');
        } finally {
            setIsExportingInventory(false);
        }
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        // CA1: validar tamano antes de parsear (evita crash del hilo con xlsx)
        if (file.size > MAX_IMPORT_SIZE_MB * 1024 * 1024) {
            showToast(t('inventory.list.errors.fileTooLarge', { size: MAX_IMPORT_SIZE_MB }), 'error');
            e.target.value = '';
            return;
        }

        const result = await processImport(file);

        // Reset file input
        e.target.value = '';

        if (result.success) {
            // CA3/CA4: modal de resumen en lugar de solo Toast
            setImportSummary({
                totalRows: result.totalRows ?? 0,
                successCount: result.successCount ?? 0,
                errorCount: result.errorCount ?? 0,
                errors: result.errors ?? [],
                newCount: result.newCount,
                updatedCount: result.updatedCount,
                versionId: result.versionId,
            });

            if (result.errorCount && result.errorCount > 0) {
                updateParams({ tab: 'cuarentena' });
            } else {
                injectQuarantineItems([]);
            }

            reloadFromFirstPage();

            // Auditoria de Carga (US-AUD-01)
            import('../../../services/auditService').then(({ auditService }) => {
                auditService.logAction('UPLOAD', 'inventory_excel');
            });
        } else {
            showToast(result.message, 'error');
        }
    };

    // ── Acciones de fila ────────────────────────────────────────────────────────────────
    /** Dar de baja / Reactivar: misma semantica que el toggle de siempre (unavailable -> active, resto -> unavailable). */
    const toggleAvailability = async (product: Product) => {
        const newStatus = toggleTargetStatus(product.status);
        list.patchRow(product.id, { status: newStatus }); // optimista

        try {
            await productService.updateStock(product.id, product.available_quantity, newStatus);
            showToast(t('products.availability_success', { status: t(`products.availability_${newStatus === 'active' ? 'disponible' : 'no_disponible'}`) }), 'success');
            void summary.refetch();
        } catch (err) {
            console.error('Toggle availability error:', err);
            showToast(t('products.availability_error'), 'error');
            list.patchRow(product.id, { status: product.status }); // revierte
        }
    };

    /** Stock/precio ya persistidos: parchea la fila (no recarga: bajo `menos-stock` saltaria) y refresca KPIs/chips. */
    const handleLotSaved = (productId: string, patch: Partial<Product>) => {
        list.patchRow(productId, patch);
        void summary.refetch();
    };

    /** La foto aplica a todo el grupo (nombre + calibre + calidad); solo se refleja en la lista, sin recargar. */
    const handlePhotoChange = (product: Product, imageUrl: string | null) => {
        list.patchRows(rows => applyGroupImage(rows, product, imageUrl));
        showToast(t(imageUrl ? 'inventory.image.updated' : 'inventory.image.removed'), 'success');
    };

    /** La unidad aplica a todo el grupo (nombre + calibre + calidad); se refleja en la lista sin recargar. */
    const handleUnitSaved = (product: Product, saleUnit: SaleUnit | null) => {
        list.patchRows(rows => applyGroupUnit(rows, product, saleUnit));
        setUnitProduct(null);
        showToast(t('inventory.list.modals.unit.saved'), 'success');
    };

    const handleLotAction = (action: LotAction, product: Product) => {
        switch (action) {
            case 'unit': setUnitProduct(product); break;
            case 'detail': setSelectedHistoryProduct(product); break;
            case 'stock': setAdjusting({ product, mode: 'stock' }); break;
            case 'price': setAdjusting({ product, mode: 'price' }); break;
            case 'photo': setPhotoProduct(product); break;
            default: setPendingToggle(product); // 'baja' | 'reactivar': pide confirmacion
        }
    };

    /** Reactivar solo para `unavailable`; el resto se da de baja (misma regla que el menu). */
    const confirmKind = pendingToggle && !canDarDeBaja(pendingToggle.status) ? 'reactivar' : 'baja';
    const confirmToggle = () => {
        const product = pendingToggle;
        setPendingToggle(null);
        if (product) void toggleAvailability(product);
    };

    // ── Pestanas ────────────────────────────────────────────────────────────────────────
    const showQuarantineTab = quarantineItems.length > 0 || quarantineDBCount > 0 || params.tab === 'cuarentena';
    const tabItems: TabItem[] = [
        { key: 'inventario', label: t('inventory.list.tabs.inventario'), count: summaryUnavailable ? undefined : summary.kpis.lotCount },
        ...(showQuarantineTab
            ? [{ key: 'cuarentena', label: t('inventory.list.tabs.cuarentena'), count: quarantineItems.length > 0 ? quarantineItems.length : quarantineDBCount }]
            : []),
        { key: 'importaciones', label: t('inventory.list.tabs.importaciones') },
    ];
    const onTabChange = (key: string) => {
        if ((PRODUCT_TABS as readonly string[]).includes(key)) updateParams({ tab: key as ProductTab, page: 1 });
    };

    return (
        <div className="flex flex-col gap-lg animate-in fade-in duration-300 pb-24 md:pb-0 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 mt-md">
            <PageHeader
                eyebrow={t('inventory.list.header.eyebrow')}
                title={t('inventory.list.header.title')}
                description={t('inventory.list.header.description')}
                className="flex-wrap"
                actions={
                    <>
                        <ImportExportMenu
                            isImporting={isImporting}
                            importProgress={importProgress}
                            isExporting={isExportingInventory}
                            onFileChange={handleFileUpload}
                            onExport={handleExportInventory}
                            onTemplate={() => setIsTemplateModalOpen(true)}
                        />
                        {canAddProduct && (
                            <Button onClick={() => setIsAddProductModalOpen(true)} className="flex items-center justify-center gap-2 h-10 px-md shadow-sm">
                                <PackagePlus size={18} />
                                <span className="whitespace-nowrap">{t('inventory.list.actions.register')}</span>
                            </Button>
                        )}
                    </>
                }
            />

            {summary.error != null && (
                <Banner
                    variant="error"
                    title={t('inventory.list.errors.summaryFailed')}
                    action={<Button variant="ghost" onClick={() => { void summary.refetch(); }}>{t('inventory.list.errors.retry')}</Button>}
                />
            )}

            <InventoryKpis kpis={summary.kpis} loading={summaryUnavailable} />

            <Tabs items={tabItems} value={params.tab} onChange={onTabChange} ariaLabel={t('inventory.list.tabs.label')} />

            {params.tab === 'inventario' && (
                <div className="flex flex-col gap-md">
                    <CategoryChips
                        categories={summary.categories}
                        countsByCategory={summary.countsByCategory}
                        totalCount={summary.kpis.lotCount}
                        selected={listParams.cat}
                        loading={summaryUnavailable}
                        onChange={cat => updateParams({ cat, page: 1 })}
                    />
                    <InventoryToolbar q={params.q} orden={params.orden} onChange={updateParams} />
                    {list.error != null && (
                        <Banner variant="error" title={t('inventory.list.errors.loadFailed')} />
                    )}
                    <InventoryList
                        rows={list.data}
                        loading={list.isLoading}
                        maxStock={summary.maxStock}
                        today={today}
                        onAction={canEditInventory ? handleLotAction : undefined}
                        totalCount={list.count}
                        page={params.page}
                        pageSize={PRODUCT_PAGE_SIZE}
                        onPageChange={page => updateParams({ page })}
                    />
                </div>
            )}

            {params.tab === 'cuarentena' && (
                <div className="bg-white rounded-lg shadow-cards border border-warning/30 mt-0 relative z-0 animate-in fade-in duration-300">
                    <div className="p-sm">
                        <Banner
                            variant="warning"
                            title={t('products.quarantine_rejected_title')}
                            description={t('products.quarantine_rejected_desc')}
                            action={
                                <Button
                                    variant="warning"
                                    className="flex items-center gap-2"
                                    onClick={() => exportQuarantineToExcel(quarantineItems)}
                                >
                                    <FileSpreadsheet size={16} />
                                    {t('products.btn_download_excel')}
                                </Button>
                            }
                        />
                    </div>

                    {/* Desktop View: Quarantine Table */}
                    <QuarantineTable
                        quarantineItems={quarantineItems}
                        quarantineEdits={quarantineEdits}
                        quarantineFieldErrors={quarantineFieldErrors}
                        isQuarantineLoading={isQuarantineLoading}
                        onEditClick={setEditingQuarantineId}
                    />

                    {/* Mobile View: Quarantine Cards */}
                    <QuarantineCards
                        quarantineItems={quarantineItems}
                        quarantineEdits={quarantineEdits}
                        quarantineFieldErrors={quarantineFieldErrors}
                        isQuarantineLoading={isQuarantineLoading}
                        onEditClick={setEditingQuarantineId}
                    />
                </div>
            )}

            {params.tab === 'importaciones' && <ImportHistoryPanel tenantId={tenantId} />}

            {/* Agregar lote (CA-1..CA-9) */}
            {isAddProductModalOpen && (
                <AddProductModal
                    onClose={() => setIsAddProductModalOpen(false)}
                    onSuccess={reloadFromFirstPage}
                />
            )}

            {importSummary && (
                <ImportSummaryModal
                    summary={importSummary}
                    onClose={() => setImportSummary(null)}
                    onViewQuarantine={() => { setImportSummary(null); updateParams({ tab: 'cuarentena' }); }}
                />
            )}

            {isTemplateModalOpen && (
                <TemplateModal onClose={() => setIsTemplateModalOpen(false)} onDownload={() => { void handleDownloadTemplate(); }} />
            )}

            <QuarantineEditModal
                item={editingQuarantineId ? (quarantineItems.find(q => q.id === editingQuarantineId) || null) : null}
                edits={editingQuarantineId ? quarantineEdits[editingQuarantineId] : null}
                localErrs={editingQuarantineId ? quarantineFieldErrors[editingQuarantineId] : null}
                isPromoting={isPromoting === editingQuarantineId}
                onClose={() => setEditingQuarantineId(null)}
                onEdit={(field, value) => editingQuarantineId && handleQuarantineEdit(editingQuarantineId, field, value)}
                onPromote={() => editingQuarantineId && handlePromote(editingQuarantineId)}
            />

            {adjusting && (
                <AdjustLotModal
                    key={`${adjusting.mode}-${adjusting.product.id}`}
                    product={adjusting.product}
                    mode={adjusting.mode}
                    onClose={() => setAdjusting(null)}
                    onSaved={patch => handleLotSaved(adjusting.product.id, patch)}
                />
            )}

            {photoProduct && (
                <ProductPhotoModal
                    key={photoProduct.id}
                    product={photoProduct}
                    onClose={() => setPhotoProduct(null)}
                    onChange={imageUrl => handlePhotoChange(photoProduct, imageUrl)}
                />
            )}

            {unitProduct && (
                <ProductUnitModal
                    key={unitProduct.id}
                    product={unitProduct}
                    onClose={() => setUnitProduct(null)}
                    onSaved={saleUnit => handleUnitSaved(unitProduct, saleUnit)}
                />
            )}

            {/* Dar de baja / Reactivar piden confirmacion (cancelar = sin llamada al servicio) */}
            <ConfirmModal
                isOpen={pendingToggle !== null}
                onClose={() => setPendingToggle(null)}
                onConfirm={confirmToggle}
                variant={confirmKind === 'baja' ? 'danger' : 'success'}
                title={t(`inventory.list.confirm.${confirmKind}.title`)}
                message={t(`inventory.list.confirm.${confirmKind}.message`, { name: pendingToggle?.name ?? '', lot: pendingToggle?.shipment_number ?? '' })}
                confirmLabel={t(`inventory.list.confirm.${confirmKind}.confirm`)}
                cancelLabel={t('inventory.list.modals.cancel')}
            />

            {/* Detalle del lote: historial de cambios (US-INV-04 CA4) */}
            <ProductHistoryModal
                isOpen={!!selectedHistoryProduct}
                onClose={() => setSelectedHistoryProduct(null)}
                product={selectedHistoryProduct}
                tenantId={tenantId}
            />
        </div>
    );
};
