/**
 * CARACTERIZACION de Productos / Inventario (R4a, Batch 1; tareas 1.1 y 1.2).
 *
 * Congela, en la frontera del servicio, los comportamientos que DEBEN sobrevivir al rediseno por lote.
 * Se escribio VERDE sobre el `ProductManagementView` actual (tabla + tarjetas con editores inline).
 * Los mocks viven SOLO en la frontera: `productService`, `useInventoryImport`, `exportUtils`, `xlsx`,
 * `auditService`, `authStore`, `ToastContext`, `react-i18next`, y se stubean los modales/imagen pesados.
 *
 * Que se migra al contenedor reescrito (3.7 / 4.x) y que NO:
 *  - Se migra: la forma de DISPARAR cada accion (hoy botones inline; luego menu "..."). Los puntos aislados
 *    son `openStockEditor`, `openPriceEditor` y `clickToggle`.
 *  - DESCARTADO a proposito (no se migra, no se prueba aqui): editores inline de stock/precio, selector de
 *    tamano de pagina (20/50/100/200), "Cargar mas" movil, orden por calibre en cliente, filtrado de texto
 *    en cliente sobre la pagina cargada.
 *
 * ACTUALIZADO EN R4a Batch 3 (rediseno del contenedor, 3.7) — cambios INTENCIONALES de la UI, no del contrato:
 *  - La lista pide pagina de 25 y un 7mo argumento `options` ({ sort: 'menos-stock', searchSku: true, ... }).
 *  - Los puntos de disparo cambian: exportar/plantilla viven en el menu "Importar o exportar"; "Agregar producto"
 *    es "Registrar lote"; las pestanas son `Tabs` (role=tab) con labels `inventory.list.tabs.*`; "ver historial"
 *    y "dar de baja/reactivar" salen del menu de fila.
 *  - El mensaje de archivo > 10 MB ahora sale de i18n (`inventory.list.errors.fileTooLarge`).
 *  - R4a Batch 4 (4.2): las pruebas de editar stock/precio se REACTIVARON con las aserciones SIN cambios; solo se
 *    re-apuntaron `openStockEditor`/`openPriceEditor`/`commitEditor` al menu de fila + AdjustLotModal ("Guardar").
 *  - R4a Batch 4 (4.4): Dar de baja / Reactivar piden confirmacion (ConfirmModal); `clickToggle` ahora tambien
 *    confirma. La semantica (updateStock, toasts, revert) no cambia.
 *
 * NO se congelan (bugs que R6 corrige a proposito):
 *  - `daysInStorage` (diferencia UTC vs fecha local): no se asierta la columna "dias en bodega".
 *  - Cuarentena visible solo si la lista de lotes no esta vacia: aqui la lista siempre es NO vacia y
 *    nunca se asierta el caso "inventario vacio + cuarentena".
 *
 * SEMANTICA DEL TOGGLE DE DISPONIBILIDAD (define "Reactivar", R4):
 *  - Desde cualquier estado distinto de 'unavailable' ('active' O 'incomplete') -> nuevo estado 'unavailable'.
 *  - Desde 'unavailable' -> SIEMPRE 'active' (nunca "el estado previo"): un lote 'incomplete' (cantidad 0)
 *    dado de baja y reactivado vuelve como 'active'. La cantidad se reenvia sin cambios.
 *  - Es optimista y revierte al estado original si `updateStock` falla.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from '../dispatch/dispatchTestUtils';
import { EXCEL_HEADERS } from '../../../config/constants';

const mocks = vi.hoisted(() => ({
    getProducts: vi.fn(),
    getInventoryStats: vi.fn(),
    getInventorySummary: vi.fn(),
    getCategories: vi.fn(),
    getImportHistory: vi.fn(),
    getAllProductsForExport: vi.fn(),
    getQuarantinedProducts: vi.fn(),
    updateStock: vi.fn(),
    updatePrice: vi.fn(),
    processImport: vi.fn(),
    exportToExcel: vi.fn(),
    exportQuarantineToExcel: vi.fn(),
    writeFile: vi.fn(),
    logAction: vi.fn(),
    toast: vi.fn(),
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as Record<string, unknown>,
    permissions: [{ resource: 'inventario', can_create: true, can_edit: true }] as Record<string, unknown>[],
}));

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../services/productService', () => ({
    INITIAL_FILTERS: { category: '', caliber: '', brand: '', quality: '', shipmentNumber: '' },
    productService: {
        getProducts: mocks.getProducts,
        getInventoryStats: mocks.getInventoryStats,
        getInventorySummary: mocks.getInventorySummary,
        getCategories: mocks.getCategories,
        getImportHistory: mocks.getImportHistory,
        getAllProductsForExport: mocks.getAllProductsForExport,
        getQuarantinedProducts: mocks.getQuarantinedProducts,
        updateStock: mocks.updateStock,
        updatePrice: mocks.updatePrice,
    },
}));
vi.mock('./useInventoryImport', () => ({
    productSchema: { parse: vi.fn() },
    useInventoryImport: () => ({
        processImport: mocks.processImport,
        isImporting: false,
        importProgress: { current: 0, total: 0 },
    }),
}));
vi.mock('../../../utils/exportUtils', () => ({
    exportToExcel: mocks.exportToExcel,
    exportQuarantineToExcel: mocks.exportQuarantineToExcel,
}));
vi.mock('xlsx', () => ({
    utils: {
        json_to_sheet: () => ({}),
        book_new: () => ({}),
        book_append_sheet: vi.fn(),
    },
    writeFile: mocks.writeFile,
}));
vi.mock('../../../services/auditService', () => ({ auditService: { logAction: mocks.logAction } }));
vi.mock('../../../store/authStore', () => ({
    useAuthStore: () => ({ profile: mocks.profile, permissions: mocks.permissions }),
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));

// Modales / widgets pesados: stubs minimos (la caracterizacion es contra el servicio, no contra su UI).
vi.mock('./components/AddProductModal', () => ({
    AddProductModal: ({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) => (
        <div data-testid="add-modal">
            <button onClick={onSuccess}>stub-add-success</button>
            <button onClick={onClose}>stub-add-close</button>
        </div>
    ),
}));
vi.mock('./components/ProductHistoryModal', () => ({
    ProductHistoryModal: ({ isOpen, product }: { isOpen: boolean; product: { name: string } | null }) =>
        isOpen && product ? <div data-testid="history-modal">{product.name}</div> : null,
}));
vi.mock('./components/ProductImageControl', () => ({ ProductImageControl: () => <span data-testid="img-stub" /> }));
vi.mock('./components/QuarantineEditModal', () => ({ QuarantineEditModal: () => null }));
vi.mock('./components/QuarantineTable', () => ({
    QuarantineTable: ({ quarantineItems }: { quarantineItems: { name: string }[] }) => (
        <div data-testid="quarantine-table">{quarantineItems.map(q => q.name).join(',')}</div>
    ),
}));
vi.mock('./components/QuarantineCards', () => ({ QuarantineCards: () => null }));

import { ProductManagementView } from './ProductManagementView';

const LIST_STATUSES = ['active', 'incomplete', 'unavailable'];
const FILTERS = { category: '', caliber: '', brand: '', quality: '', shipmentNumber: '' };

type P = Record<string, unknown>;
const product = (over: P = {}): P => ({
    id: 'p1',
    tenant_id: 't1',
    status: 'active',
    name: 'Aguacate Hass',
    category_id: 'c1',
    brand: 'Mission',
    caliber: '48',
    quality: 'CAT 1',
    shipment_number: 'EMB-001',
    sku_sintetico: 'SKU-1',
    entry_date: '2026-12-01',
    available_quantity: 30,
    price: 10,
    image_url: null,
    created_at: '2026-12-01T00:00:00Z',
    category: 'Frutas',
    ...over,
});

const loadList = (data: P[], count = data.length) => {
    mocks.getProducts.mockResolvedValue({ data, count });
};

const renderView = async (data: P[] = [product()], waitFor1 = data[0]?.name as string | undefined, url = '/inventario') => {
    loadList(data);
    render(<MemoryRouter initialEntries={[url]}><ProductManagementView /></MemoryRouter>);
    if (waitFor1) await screen.findAllByText(waitFor1);
};

/** Llamada de lista del rediseno: pagina de 25 + `options` (orden del servidor por defecto "menos-stock"). */
const listCall = (page: number, q: string) =>
    [page, q, 25, LIST_STATUSES, FILTERS, true, expect.objectContaining({ sort: 'menos-stock', searchSku: true })] as const;

// Puntos de disparo aislados. Stock/precio (R4a 4.2): menu de fila -> AdjustLotModal -> "Guardar".
const openStockEditor = () => { openRowMenu(); fireEvent.click(screen.getByRole('menuitem', { name: 'inventory.list.menu.adjustStock' })); };
const openPriceEditor = () => { openRowMenu(); fireEvent.click(screen.getByRole('menuitem', { name: 'inventory.list.menu.changePrice' })); };
const editorInput = () => screen.getAllByRole('spinbutton')[0];
const commitEditor = () => fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.save' }));
const confirmToggle = (item: 'baja' | 'reactivar') =>
    fireEvent.click(screen.getByRole('button', { name: `inventory.list.confirm.${item}.confirm` }));
const openRowMenu = (index = 0) =>
    fireEvent.click(screen.getAllByRole('button', { name: /inventory\.list\.row\.menuLabel/ })[index]);
const rowMenuItems = () => screen.queryAllByRole('menuitem').map(i => i.textContent);
/** Dar de baja / Reactivar: abre el menu de la primera fila, elige el item y CONFIRMA en el ConfirmModal (R4a 4.4). */
const clickToggle = (item: 'baja' | 'reactivar') => {
    openRowMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: item === 'baja' ? 'inventory.list.menu.darDeBaja' : 'inventory.list.menu.reactivar' }));
    confirmToggle(item);
};
const addButton = () => screen.queryByText('inventory.list.actions.register');
const clickImportExportItem = (labelKey: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'inventory.list.actions.importExport' }));
    fireEvent.click(screen.getByRole('menuitem', { name: labelKey }));
};

const fileInput = () => screen.getByTitle('products.btn_import') as HTMLInputElement;
const uploadFile = (file: File) => fireEvent.change(fileInput(), { target: { files: [file] } });
const smallFile = () => new File(['x'], 'lotes.xlsx');

beforeEach(() => {
    vi.clearAllMocks();
    mocks.profile = { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] };
    mocks.permissions = [{ resource: 'inventario', can_create: true, can_edit: true }];
    mocks.getInventoryStats.mockResolvedValue({ activeCount: 7, latestQuarantineData: null });
    mocks.getInventorySummary.mockResolvedValue([]);
    mocks.getCategories.mockResolvedValue([]);
    mocks.getImportHistory.mockResolvedValue([]);
    mocks.getAllProductsForExport.mockResolvedValue([]);
    mocks.getQuarantinedProducts.mockResolvedValue([]);
    mocks.updateStock.mockResolvedValue(undefined);
    mocks.updatePrice.mockResolvedValue(undefined);
    mocks.exportToExcel.mockResolvedValue(undefined);
    mocks.processImport.mockResolvedValue({ success: true, message: 'ok', totalRows: 3, successCount: 3, errorCount: 0, errors: [] });
});

describe('ProductManagementView — caracterizacion (R4a Batch 1)', () => {
    describe('lista y busqueda (frontera: getProducts)', () => {
        it('carga la lista pidiendo pagina 1, 25, los 3 estados, INITIAL_FILTERS, excludeHistorical=true y orden del servidor', async () => {
            await renderView([product({ name: 'Aguacate Hass' }), product({ id: 'p2', name: 'Uva Red Globe' })]);

            expect(mocks.getProducts).toHaveBeenCalledWith(...listCall(1, ''));
            expect(screen.getAllByText('Uva Red Globe').length).toBeGreaterThan(0);
            expect(mocks.getInventoryStats).toHaveBeenCalledWith('t1');
        });

        it('la busqueda llega al servicio (con debounce) y vuelve a pagina 1', async () => {
            await renderView();
            mocks.getProducts.mockClear();

            fireEvent.change(screen.getByPlaceholderText('inventory.list.search.placeholder'), { target: { value: 'uva' } });

            await waitFor(
                () => expect(mocks.getProducts).toHaveBeenCalledWith(...listCall(1, 'uva')),
                { timeout: 3000 },
            );
        });
    });

    describe('edicion de stock (frontera: updateStock) — via AdjustLotModal (R4a 4.2)', () => {
        it('guardar stock de un lote activo -> updateStock(id, nuevo, "active") + toast de exito', async () => {
            await renderView([product({ id: 'p1', status: 'active', available_quantity: 30 })]);

            openStockEditor();
            fireEvent.change(editorInput(), { target: { value: '45' } });
            commitEditor();

            await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 45, 'active'));
            await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.success_stock_update', 'success'));
        });

        it('un lote "incomplete" editado pasa a "active" (cualquier estado distinto de unavailable)', async () => {
            await renderView([product({ id: 'p3', status: 'incomplete', available_quantity: 0 })]);

            openStockEditor();
            fireEvent.change(editorInput(), { target: { value: '12' } });
            commitEditor();

            await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p3', 12, 'active'));
        });

        it('un lote "unavailable" conserva "unavailable" al editar su stock (pausa manual)', async () => {
            await renderView([product({ id: 'p2', status: 'unavailable', available_quantity: 5 })]);

            openStockEditor();
            fireEvent.change(editorInput(), { target: { value: '9' } });
            commitEditor();

            await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p2', 9, 'unavailable'));
        });

        it('si el valor no cambia, NO llama al servicio', async () => {
            await renderView([product({ available_quantity: 30 })]);

            openStockEditor();
            commitEditor();

            // El editor se cierra (ya no hay inputs numericos) sin tocar el servicio.
            await waitFor(() => expect(screen.queryAllByRole('spinbutton')).toHaveLength(0));
            expect(mocks.updateStock).not.toHaveBeenCalled();
        });

        it('si updateStock falla muestra toast de error', async () => {
            mocks.updateStock.mockRejectedValueOnce(new Error('boom'));
            await renderView([product({ available_quantity: 30 })]);

            openStockEditor();
            fireEvent.change(editorInput(), { target: { value: '31' } });
            commitEditor();

            await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.stock_update_error', 'error'));
        });
    });

    describe('edicion de precio (frontera: updatePrice) — via AdjustLotModal (R4a 4.2)', () => {
        it('guardar precio -> updatePrice(id, nuevo) + toast de exito', async () => {
            await renderView([product({ id: 'p1', price: 10 })]);

            openPriceEditor();
            fireEvent.change(editorInput(), { target: { value: '12.5' } });
            commitEditor();

            await waitFor(() => expect(mocks.updatePrice).toHaveBeenCalledWith('p1', 12.5));
            await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.success_price_update', 'success'));
            expect(mocks.updateStock).not.toHaveBeenCalled();
        });

        it('precio sin cambio -> no llama al servicio; precio con error -> toast de error', async () => {
            mocks.updatePrice.mockRejectedValueOnce(new Error('boom'));
            await renderView([product({ id: 'p1', price: 10 })]);

            openPriceEditor();
            commitEditor(); // mismo valor
            await waitFor(() => expect(screen.queryAllByRole('spinbutton')).toHaveLength(0));
            expect(mocks.updatePrice).not.toHaveBeenCalled();

            openPriceEditor();
            fireEvent.change(editorInput(), { target: { value: '11' } });
            commitEditor();
            await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.price_update_error', 'error'));
        });
    });

    describe('toggle de disponibilidad (frontera: updateStock) — define "Reactivar"', () => {
        it('lote activo -> updateStock(id, cantidad, "unavailable") + toast "no disponible"', async () => {
            await renderView([product({ id: 'p1', status: 'active', available_quantity: 30 })]);

            clickToggle('baja');

            await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 30, 'unavailable'));
            await waitFor(() =>
                expect(mocks.toast).toHaveBeenCalledWith('products.availability_success|status=products.availability_no_disponible', 'success'),
            );
        });

        it('lote "unavailable" -> updateStock(id, cantidad, "active") + toast "disponible" (Reactivar)', async () => {
            await renderView([product({ id: 'p2', status: 'unavailable', available_quantity: 5 })]);

            clickToggle('reactivar');

            await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p2', 5, 'active'));
            await waitFor(() =>
                expect(mocks.toast).toHaveBeenCalledWith('products.availability_success|status=products.availability_disponible', 'success'),
            );
        });

        it('lote "incomplete" dado de baja y reactivado vuelve como "active" (NO restaura "incomplete")', async () => {
            await renderView([product({ id: 'p3', status: 'incomplete', available_quantity: 0 })]);

            // baja: incomplete -> unavailable (cantidad 0 intacta)
            clickToggle('baja');
            await waitFor(() => expect(mocks.updateStock).toHaveBeenNthCalledWith(1, 'p3', 0, 'unavailable'));

            // reactivar: unavailable -> active (no al estado previo "incomplete")
            await waitFor(() => {
                openRowMenu();
                expect(rowMenuItems()).toContain('inventory.list.menu.reactivar');
            });
            fireEvent.click(screen.getByRole('menuitem', { name: 'inventory.list.menu.reactivar' }));
            confirmToggle('reactivar');
            await waitFor(() => expect(mocks.updateStock).toHaveBeenNthCalledWith(2, 'p3', 0, 'active'));
        });

        it('si updateStock falla: toast de error y el estado se revierte al original', async () => {
            mocks.updateStock.mockRejectedValueOnce(new Error('boom'));
            await renderView([product({ id: 'p1', status: 'active', available_quantity: 30 })]);

            clickToggle('baja');

            await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.availability_error', 'error'));
            // Revertido: el lote vuelve a ofrecer "dar de baja" y no "reactivar".
            await waitFor(() => {
                openRowMenu();
                expect(rowMenuItems()).toContain('inventory.list.menu.darDeBaja');
            });
            expect(rowMenuItems()).not.toContain('inventory.list.menu.reactivar');
        });
    });

    describe('exportar / plantilla', () => {
        it('exportar -> getAllProductsForExport(3 estados) + exportToExcel con filas mapeadas + auditoria + toast', async () => {
            mocks.getAllProductsForExport.mockResolvedValue([
                product({ name: 'Aguacate Hass', available_quantity: 30, price: 10, sku_sintetico: 'SKU-1' }),
            ]);
            await renderView();

            clickImportExportItem('products.btn_export_all');

            await waitFor(() => expect(mocks.exportToExcel).toHaveBeenCalledTimes(1));
            expect(mocks.getAllProductsForExport).toHaveBeenCalledWith(LIST_STATUSES);
            const [rows, fileName, sheet] = mocks.exportToExcel.mock.calls[0] as [Record<string, unknown>[], string, string];
            expect(rows).toHaveLength(1);
            expect(rows[0][EXCEL_HEADERS.PRODUCTO]).toBe('Aguacate Hass');
            expect(rows[0][EXCEL_HEADERS.INVENTARIO]).toBe(30);
            expect(rows[0][EXCEL_HEADERS.PRECIO]).toBe(10);
            expect(rows[0]['SKU']).toBe('SKU-1');
            expect(fileName).toMatch(/^Inventario_Completo_\d{4}-\d{2}-\d{2}$/);
            expect(sheet).toBe('Inventario');
            await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.export_success', 'success'));
            await waitFor(() => expect(mocks.logAction).toHaveBeenCalledWith('EXPORT', 'inventory_excel'));
        });

        it('exportar sin productos -> toast informativo y NO genera el archivo', async () => {
            mocks.getAllProductsForExport.mockResolvedValue([]);
            await renderView();

            clickImportExportItem('products.btn_export_all');

            await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.no_products_export', 'info'));
            expect(mocks.exportToExcel).not.toHaveBeenCalled();
        });

        it('plantilla -> abre modal y "descargar" llama xlsx.writeFile con PlantillaBase_Lotes.xlsx y cierra el modal', async () => {
            await renderView();

            clickImportExportItem('products.btn_template');
            expect(screen.getByText('products.modal_template_title')).toBeInTheDocument();

            fireEvent.click(screen.getByText('products.btn_download_xlsx'));

            await waitFor(() => expect(mocks.writeFile).toHaveBeenCalledTimes(1));
            expect(mocks.writeFile.mock.calls[0][1]).toBe('PlantillaBase_Lotes.xlsx');
            await waitFor(() => expect(screen.queryByText('products.modal_template_title')).not.toBeInTheDocument());
        });
    });

    describe('importacion (frontera: useInventoryImport)', () => {
        it('import exitoso sin errores -> modal de resumen con conteos, recarga lista pag. 1 y audita UPLOAD', async () => {
            mocks.processImport.mockResolvedValue({
                success: true, message: 'ok', totalRows: 8, successCount: 8, errorCount: 0, errors: [], newCount: 5, updatedCount: 3, versionId: 'V9',
            });
            await renderView();
            mocks.getProducts.mockClear();

            const file = smallFile();
            uploadFile(file);

            expect(await screen.findByText('products.modal_import_title')).toBeInTheDocument();
            expect(mocks.processImport).toHaveBeenCalledWith(file);
            expect(screen.getByText('products.import_success_all', { exact: false })).toBeInTheDocument();
            expect(screen.getByText('8', { selector: 'span.text-success' })).toBeInTheDocument();
            await waitFor(() =>
                expect(mocks.getProducts).toHaveBeenCalledWith(...listCall(1, '')),
            );
            await waitFor(() => expect(mocks.logAction).toHaveBeenCalledWith('UPLOAD', 'inventory_excel'));
            // Sin errores: no se fue a cuarentena.
            expect(mocks.getQuarantinedProducts).not.toHaveBeenCalled();
        });

        it('import con errores -> resumen lista los errores y la vista cambia a cuarentena (carga getQuarantinedProducts)', async () => {
            mocks.processImport.mockResolvedValue({
                success: true, message: 'ok', totalRows: 4, successCount: 3, errorCount: 1, errors: ['Fila 2: calibre requerido'],
            });
            mocks.getQuarantinedProducts.mockResolvedValue([{ id: 'q1', name: 'Fila Mala' }]);
            await renderView();

            uploadFile(smallFile());

            expect(await screen.findByText('Fila 2: calibre requerido')).toBeInTheDocument();
            await waitFor(() => expect(screen.getByTestId('quarantine-table')).toHaveTextContent('Fila Mala'));
            expect(mocks.getQuarantinedProducts).toHaveBeenCalledWith('t1');
        });

        it('import fallido -> toast de error con el mensaje del servicio y sin modal de resumen', async () => {
            mocks.processImport.mockResolvedValue({ success: false, message: 'Encabezados invalidos' });
            await renderView();

            uploadFile(smallFile());

            await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('Encabezados invalidos', 'error'));
            expect(screen.queryByText('products.modal_import_title')).not.toBeInTheDocument();
        });

        it('archivo mayor a 10 MB -> toast de error y NO procesa el import', async () => {
            await renderView();

            const big = new File(['x'], 'enorme.xlsx');
            Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
            uploadFile(big);

            await waitFor(() =>
                expect(mocks.toast).toHaveBeenCalledWith('inventory.list.errors.fileTooLarge|size=10', 'error'),
            );
            expect(mocks.processImport).not.toHaveBeenCalled();
        });
    });

    describe('pestanas', () => {
        it('pestana historial -> getImportHistory(tenant) y muestra los registros', async () => {
            mocks.getImportHistory.mockResolvedValue([
                { id: 'abcdef12-0000', file_name: 'carga_dic.xlsx', row_count: 10, success_count: 9, error_count: 1, created_at: '2026-12-10T10:00:00Z', created_by_name: 'Ana Admin', metadata: { new_count: 6, updated_count: 3 } },
            ]);
            await renderView();

            fireEvent.click(screen.getByRole('tab', { name: /inventory\.list\.tabs\.importaciones/ }));

            await waitFor(() => expect(mocks.getImportHistory).toHaveBeenCalledWith('t1'));
            expect((await screen.findAllByText('carga_dic.xlsx')).length).toBeGreaterThan(0);
            expect(screen.getAllByText('Ana Admin').length).toBeGreaterThan(0);
        });

        it('cuarentena visible desde la BD (stats) y su pestana carga los items', async () => {
            mocks.getInventoryStats.mockResolvedValue({ activeCount: 7, latestQuarantineData: [{ id: 'q9', name: 'Lote En Cuarentena' }] });
            mocks.getQuarantinedProducts.mockResolvedValue([{ id: 'q9', name: 'Lote En Cuarentena' }]);
            await renderView();

            const tab = await screen.findByRole('tab', { name: /inventory\.list\.tabs\.cuarentena/ });
            fireEvent.click(tab);

            expect(await screen.findByTestId('quarantine-table')).toHaveTextContent('Lote En Cuarentena');
            expect(mocks.getQuarantinedProducts).toHaveBeenCalledWith('t1');
        });
    });

    describe('permisos y modales', () => {
        it('con inventario.can_create se ofrece agregar producto y al exito recarga la lista pag. 1', async () => {
            await renderView();
            expect(addButton()).toBeInTheDocument();
            mocks.getProducts.mockClear();

            fireEvent.click(addButton() as HTMLElement);
            fireEvent.click(await screen.findByText('stub-add-success'));

            await waitFor(() =>
                expect(mocks.getProducts).toHaveBeenCalledWith(...listCall(1, '')),
            );
        });

        it('sin inventario.can_create NO se ofrece agregar producto', async () => {
            mocks.permissions = [{ resource: 'inventario', can_create: false, can_edit: true }];
            await renderView();

            expect(addButton()).not.toBeInTheDocument();
            // Triangulacion: el resto de acciones de cabecera sigue ahi (la vista si renderizo).
            expect(screen.getByRole('button', { name: 'inventory.list.actions.importExport' })).toBeInTheDocument();
        });

        it('"ver historial" de un lote abre el modal de historial de ese producto', async () => {
            await renderView([product({ name: 'Aguacate Hass' }), product({ id: 'p2', name: 'Uva Red Globe' })]);
            expect(screen.queryByTestId('history-modal')).not.toBeInTheDocument();

            // El orden lo define el servidor: Aguacate Hass es la primera fila.
            openRowMenu();
            fireEvent.click(screen.getByRole('menuitem', { name: 'inventory.list.menu.detail' }));

            const modal = await screen.findByTestId('history-modal');
            expect(within(modal).getByText('Aguacate Hass')).toBeInTheDocument();
        });
    });
});
