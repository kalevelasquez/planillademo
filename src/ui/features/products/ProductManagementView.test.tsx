/**
 * Integracion del contenedor Productos (R4a Batch 4): menu de fila, modales de stock/precio/foto, baja/reactivar con
 * confirmacion, chip "Dados de baja" y pestanas por URL. Frontera: `productService`, auth, toast, i18n.
 * Los contratos heredados (updateStock/updatePrice/import/export) viven en la prueba de caracterizacion.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { i18nMock } from '../dispatch/dispatchTestUtils';

const mocks = vi.hoisted(() => ({
    getProducts: vi.fn(),
    getInventoryStats: vi.fn(),
    getInventorySummary: vi.fn(),
    getCategories: vi.fn(),
    getImportHistory: vi.fn(),
    getQuarantinedProducts: vi.fn(),
    updateStock: vi.fn(),
    updatePrice: vi.fn(),
    updateSaleUnit: vi.fn(),
    getTenantSaleUnit: vi.fn(),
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
        getQuarantinedProducts: mocks.getQuarantinedProducts,
        updateStock: mocks.updateStock,
        updatePrice: mocks.updatePrice,
        updateSaleUnit: mocks.updateSaleUnit,
    },
}));
vi.mock('../../../services/tenantSaleUnitService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/tenantSaleUnitService')>()),
    getTenantSaleUnit: mocks.getTenantSaleUnit,
}));
vi.mock('./useInventoryImport', () => ({
    productSchema: { parse: vi.fn() },
    useInventoryImport: () => ({ processImport: vi.fn(), isImporting: false, importProgress: { current: 0, total: 0 } }),
}));
vi.mock('../../../utils/exportUtils', () => ({ exportToExcel: vi.fn(), exportQuarantineToExcel: vi.fn() }));
vi.mock('../../../services/auditService', () => ({ auditService: { logAction: vi.fn() } }));
vi.mock('../../../store/authStore', () => ({
    useAuthStore: () => ({ profile: mocks.profile, permissions: mocks.permissions }),
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('./components/AddProductModal', () => ({ AddProductModal: () => null }));
vi.mock('./components/ProductHistoryModal', () => ({ ProductHistoryModal: () => null }));
vi.mock('./components/QuarantineEditModal', () => ({ QuarantineEditModal: () => null }));
vi.mock('./components/QuarantineCards', () => ({ QuarantineCards: () => null }));
vi.mock('./components/QuarantineTable', () => ({
    QuarantineTable: ({ quarantineItems }: { quarantineItems: { name: string }[] }) => (
        <div data-testid="quarantine-table">{quarantineItems.map(q => q.name).join(',')}</div>
    ),
}));
// Control de imagen real stubeado: solo se ejercita el contrato con el contenedor.
vi.mock('./components/ProductImageControl', () => ({
    ProductImageControl: ({ onChange }: { onChange: (u: string | null) => void }) => (
        <button onClick={() => onChange('https://cdn/nueva.png')}>stub-upload</button>
    ),
}));

import { ProductManagementView } from './ProductManagementView';

type P = Record<string, unknown>;
const product = (over: P = {}): P => ({
    id: 'p1', tenant_id: 't1', status: 'active', name: 'Aguacate Hass', category_id: 'c1', brand: 'Mission', caliber: '48',
    quality: 'CAT 1', shipment_number: 'EMB-001', sku_sintetico: 'SKU-1', entry_date: '2026-12-01', available_quantity: 30,
    price: 10, image_url: null, created_at: '2026-12-01T00:00:00Z', category: 'Frutas', ...over,
});

const Location: React.FC = () => {
    const l = useLocation();
    const navType = useNavigationType();
    return (
        <>
            <div data-testid="loc">{l.search}</div>
            <div data-testid="navtype">{navType}</div>
        </>
    );
};

const renderView = async (data: P[] = [product()], url = '/inventario') => {
    mocks.getProducts.mockResolvedValue({ data, count: data.length });
    render(<MemoryRouter initialEntries={[url]}><ProductManagementView /><Location /></MemoryRouter>);
    if (data[0]?.name) await screen.findAllByText(data[0].name as string);
};

const openRowMenu = (index = 0) => fireEvent.click(screen.getAllByRole('button', { name: /inventory\.list\.row\.menuLabel/ })[index]);
const chooseMenuItem = (key: string, index = 0) => {
    openRowMenu(index);
    fireEvent.click(screen.getByRole('menuitem', { name: `inventory.list.menu.${key}` }));
};
const lastListCall = () => mocks.getProducts.mock.calls.at(-1) as unknown[];

beforeEach(() => {
    vi.clearAllMocks();
    mocks.profile = { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] };
    mocks.permissions = [{ resource: 'inventario', can_create: true, can_edit: true }];
    mocks.getInventoryStats.mockResolvedValue({ activeCount: 7, latestQuarantineData: null });
    mocks.getInventorySummary.mockResolvedValue([]);
    mocks.getCategories.mockResolvedValue([]);
    mocks.getImportHistory.mockResolvedValue([]);
    mocks.getQuarantinedProducts.mockResolvedValue([]);
    mocks.updateStock.mockResolvedValue(undefined);
    mocks.updatePrice.mockResolvedValue(undefined);
    mocks.updateSaleUnit.mockResolvedValue(undefined);
    mocks.getTenantSaleUnit.mockResolvedValue('unidad');
});

describe('ProductManagementView — menu de fila (4.1)', () => {
    it('con can_edit ofrece EXACTAMENTE las seis acciones y ningun "Editar producto"', async () => {
        await renderView();
        openRowMenu();
        expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual([
            'inventory.list.menu.detail',
            'inventory.list.menu.adjustStock',
            'inventory.list.menu.changePrice',
            'inventory.list.menu.changePhoto',
            'inventory.list.menu.changeUnit',
            'inventory.list.menu.darDeBaja',
        ]);
    });

    it('un lote dado de baja ofrece Reactivar en lugar de Dar de baja', async () => {
        await renderView([product({ status: 'unavailable' })]);
        openRowMenu();
        const items = screen.getAllByRole('menuitem').map(i => i.textContent);
        expect(items).toContain('inventory.list.menu.reactivar');
        expect(items).not.toContain('inventory.list.menu.darDeBaja');
        expect(items).toHaveLength(6);
    });

    it('sin can_edit no hay menu de acciones', async () => {
        mocks.permissions = [{ resource: 'inventario', can_create: true, can_edit: false }];
        await renderView();
        expect(screen.queryAllByRole('button', { name: /inventory\.list\.row\.menuLabel/ })).toHaveLength(0);
    });
});

describe('ProductManagementView — ajustar stock / precio (4.2)', () => {
    it('guardar stock parchea la fila sin recargar la lista y refresca el resumen (KPIs/chips)', async () => {
        await renderView([product({ available_quantity: 30 })]);
        mocks.getProducts.mockClear();
        const summaryCalls = mocks.getInventorySummary.mock.calls.length;

        chooseMenuItem('adjustStock');
        fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '45' } });
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.save' }));

        await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 45, 'active'));
        await waitFor(() => expect(screen.getAllByText('inventory.list.row.boxes|count=45').length).toBeGreaterThan(0));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(mocks.getProducts).not.toHaveBeenCalled();
        await waitFor(() => expect(mocks.getInventorySummary.mock.calls.length).toBeGreaterThan(summaryCalls));
    });

    it('guardar precio parchea el precio de la fila y refresca el resumen', async () => {
        await renderView([product({ price: 10 })]);
        const summaryCalls = mocks.getInventorySummary.mock.calls.length;

        chooseMenuItem('changePrice');
        fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '12.5' } });
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.save' }));

        await waitFor(() => expect(mocks.updatePrice).toHaveBeenCalledWith('p1', 12.5));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await waitFor(() => expect(mocks.getInventorySummary.mock.calls.length).toBeGreaterThan(summaryCalls));
    });

    it('un valor invalido muestra el error y no llama al servicio', async () => {
        await renderView();
        chooseMenuItem('adjustStock');
        fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '-4' } });
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.save' }));

        expect(screen.getByRole('alert')).toHaveTextContent('inventory.list.modals.invalidValue');
        expect(mocks.updateStock).not.toHaveBeenCalled();
    });
});

describe('ProductManagementView — cambiar foto (4.3)', () => {
    it('abre el modal de foto y aplica la imagen a TODO el grupo (nombre+calibre+calidad) sin tocar otros', async () => {
        await renderView([
            product({ id: 'p1', shipment_number: 'EMB-001' }),
            product({ id: 'p2', shipment_number: 'EMB-002', name: ' aguacate hass ' }), // mismo grupo (nombre normalizado)
            product({ id: 'p3', shipment_number: 'EMB-003', name: 'Uva Red Globe', caliber: '30' }),
        ]);
        const imgs = () => screen.queryAllByRole('img').map(i => `${i.getAttribute('alt')}|${i.getAttribute('src')}`);
        expect(imgs()).toHaveLength(0);

        chooseMenuItem('changePhoto');
        expect(screen.getByRole('dialog', { name: 'inventory.list.modals.photo.title' })).toBeInTheDocument();
        fireEvent.click(screen.getByText('stub-upload'));

        await waitFor(() => expect(imgs()).toHaveLength(2));
        expect(imgs().every(i => i.endsWith('|https://cdn/nueva.png'))).toBe(true);
        expect(imgs().some(i => i.startsWith('Uva'))).toBe(false);
        expect(mocks.toast).toHaveBeenCalledWith('inventory.image.updated', 'success');
    });
});

describe('ProductManagementView — cambiar unidad de venta (2b)', () => {
    it('abre el modal con la unidad vigente, avisa que aplica al grupo y guarda la unidad (o null si es la del tenant)', async () => {
        await renderView([product({ id: 'p1', sale_unit: 'caja' })]);
        chooseMenuItem('changeUnit');
        expect(screen.getByRole('dialog', { name: 'inventory.list.modals.unit.title' })).toBeInTheDocument();
        expect(screen.getByText('inventory.list.modals.unit.hint')).toBeInTheDocument();
        const select = screen.getByLabelText('inventory.list.modals.unit.label') as HTMLSelectElement;
        expect(select.value).toBe('caja');

        fireEvent.change(select, { target: { value: 'saco' } });
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.save' }));
        await waitFor(() => expect(mocks.updateSaleUnit).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), 'saco'));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'inventory.list.modals.unit.title' })).not.toBeInTheDocument());
        expect(mocks.toast).toHaveBeenCalledWith('inventory.list.modals.unit.saved', 'success');

        // La unidad del tenant ("unidad") se guarda como NULL = usar la predeterminada.
        chooseMenuItem('changeUnit');
        fireEvent.change(screen.getByLabelText('inventory.list.modals.unit.label'), { target: { value: 'unidad' } });
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.save' }));
        await waitFor(() => expect(mocks.updateSaleUnit).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p1' }), null));
    });

    it('un lote sin unidad propia muestra la predeterminada del tenant preseleccionada', async () => {
        mocks.getTenantSaleUnit.mockResolvedValue('bolsa');
        await renderView([product({ id: 'p1' })]);
        chooseMenuItem('changeUnit');
        await waitFor(() => expect((screen.getByLabelText('inventory.list.modals.unit.label') as HTMLSelectElement).value).toBe('bolsa'));
    });
});

describe('ProductManagementView — dar de baja / reactivar con confirmacion (4.4)', () => {
    it('cancelar la confirmacion NO llama al servicio', async () => {
        await renderView();
        chooseMenuItem('darDeBaja');

        expect(screen.getByText('inventory.list.confirm.baja.title')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.modals.cancel' }));

        expect(screen.queryByText('inventory.list.confirm.baja.title')).not.toBeInTheDocument();
        expect(mocks.updateStock).not.toHaveBeenCalled();
    });

    it('la confirmacion de baja nombra el lote y al confirmar da de baja y refresca el resumen', async () => {
        await renderView();
        const summaryCalls = mocks.getInventorySummary.mock.calls.length;
        chooseMenuItem('darDeBaja');

        expect(screen.getByText('inventory.list.confirm.baja.message|name=Aguacate Hass,lot=EMB-001')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.confirm.baja.confirm' }));

        await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 30, 'unavailable'));
        await waitFor(() => expect(mocks.getInventorySummary.mock.calls.length).toBeGreaterThan(summaryCalls));
    });

    it('Reactivar pide su propia confirmacion y deja el lote "active"', async () => {
        await renderView([product({ status: 'unavailable', available_quantity: 5 })]);
        chooseMenuItem('reactivar');

        expect(screen.getByText('inventory.list.confirm.reactivar.title')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.confirm.reactivar.confirm' }));

        await waitFor(() => expect(mocks.updateStock).toHaveBeenCalledWith('p1', 5, 'active'));
    });

    it('chip "Dados de baja": consulta status=unavailable sin recorte historico, queda en la URL y sobrevive al recargar', async () => {
        await renderView();
        fireEvent.click(await screen.findByRole('button', { name: /inventory\.list\.chips\.baja/ }));

        await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('cat=baja'));
        await waitFor(() => expect(lastListCall()[6]).toEqual(expect.objectContaining({ status: 'unavailable', categoryId: undefined })));

        // "Recarga": montar de nuevo con la URL guardada produce la misma consulta y muestra "Reactivar".
        mocks.getProducts.mockClear();
        document.body.innerHTML = '';
        await renderView([product({ id: 'p9', status: 'unavailable', name: 'Lote Viejo' })], '/inventario?cat=baja');
        await waitFor(() => expect(lastListCall()[6]).toEqual(expect.objectContaining({ status: 'unavailable' })));
        openRowMenu();
        expect(within(screen.getByRole('menu')).getByText('inventory.list.menu.reactivar')).toBeInTheDocument();
    });
});

describe('ProductManagementView — pestanas desde la URL (4.5)', () => {
    it('?tab=cuarentena muestra la cuarentena AUNQUE el inventario este vacio (R6) y la pestana queda visible', async () => {
        mocks.getQuarantinedProducts.mockResolvedValue([{ id: 'q1', name: 'Fila Mala' }]);
        await renderView([], '/inventario?tab=cuarentena');

        await waitFor(() => expect(screen.getByTestId('quarantine-table')).toHaveTextContent('Fila Mala'));
        expect(screen.getByRole('tab', { name: /inventory\.list\.tabs\.cuarentena/ })).toHaveAttribute('aria-selected', 'true');
    });

    it('sin items ni conteo en BD la pestana Cuarentena no aparece; Inventario e Importaciones si', async () => {
        await renderView();
        expect(screen.queryByRole('tab', { name: /inventory\.list\.tabs\.cuarentena/ })).not.toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /inventory\.list\.tabs\.inventario/ })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tab', { name: /inventory\.list\.tabs\.importaciones/ })).toBeInTheDocument();
    });

    it('cambiar de pestana escribe `tab` en la URL y volver a Inventario lo quita (default omitido)', async () => {
        await renderView();
        fireEvent.click(screen.getByRole('tab', { name: /inventory\.list\.tabs\.importaciones/ }));
        await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('tab=importaciones'));
        await waitFor(() => expect(mocks.getImportHistory).toHaveBeenCalledWith('t1'));

        fireEvent.click(screen.getByRole('tab', { name: /inventory\.list\.tabs\.inventario/ }));
        await waitFor(() => expect(screen.getByTestId('loc')).not.toHaveTextContent('tab='));
    });

    it('?tab=importaciones carga el historial (toLegacyTab -> history)', async () => {
        await renderView([], '/inventario?tab=importaciones'); // la lista no se muestra en esta pestana
        await waitFor(() => expect(mocks.getImportHistory).toHaveBeenCalledWith('t1'));
        expect(screen.getByRole('tab', { name: /inventory\.list\.tabs\.importaciones/ })).toHaveAttribute('aria-selected', 'true');
    });
});


// ── Fixes post-verify (W1-W3, W5, S1, S2) ───────────────────────────────────────────────────
const CAT_A = '11111111-1111-4111-8111-111111111111';
const CAT_B = '22222222-2222-4222-8222-222222222222';
const CAT_GHOST = '99999999-9999-4999-8999-999999999999';
const summaryRow = (over: P = {}): P => ({
    id: 's1', status: 'active', available_quantity: 30, price: 10, entry_date: '2026-12-01', category_id: CAT_A, ...over,
});
const SUMMARY_ROWS = [summaryRow(), summaryRow({ id: 's2', available_quantity: 50, category_id: CAT_B })];
const CATEGORIES = [{ id: CAT_A, tenant_id: 't1', name: 'Frutas' }, { id: CAT_B, tenant_id: 't1', name: 'Verduras' }];
const kpiRegion = () => screen.getByRole('region', { name: 'inventory.list.kpi.groupLabel' });
const loc = () => screen.getByTestId('loc').textContent ?? '';

describe('ProductManagementView — fallo del resumen (W1)', () => {
    it('muestra un banner no bloqueante con reintentar; KPIs y chips en guion (no 0) y barras sin relleno enganoso', async () => {
        mocks.getInventorySummary.mockRejectedValue(new Error('boom'));
        await renderView([product({ available_quantity: 30 })]);

        expect(await screen.findByText('inventory.list.errors.summaryFailed')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'inventory.list.errors.retry' })).toBeInTheDocument();
        await waitFor(() => expect(within(kpiRegion()).getAllByText('—')).toHaveLength(4));
        expect(within(kpiRegion()).queryByText('0')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /inventory\.list\.chips\.all/ })).toHaveTextContent('—');
        expect(screen.getByTestId('stock-bar')).toHaveAttribute('data-ratio', '0');
        // la lista sigue usable (no bloqueante)
        expect(screen.getAllByText('Aguacate Hass').length).toBeGreaterThan(0);
    });

    it('Reintentar vuelve a pedir el resumen y, al lograrlo, quita el banner y muestra los valores reales', async () => {
        mocks.getInventorySummary.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(SUMMARY_ROWS);
        mocks.getCategories.mockResolvedValue(CATEGORIES);
        await renderView();
        fireEvent.click(await screen.findByRole('button', { name: 'inventory.list.errors.retry' }));

        await waitFor(() => expect(screen.queryByText('inventory.list.errors.summaryFailed')).not.toBeInTheDocument());
        await waitFor(() => expect(within(kpiRegion()).getByText('80')).toBeInTheDocument());
        expect(within(kpiRegion()).queryByText('—')).not.toBeInTheDocument();
        expect(mocks.getInventorySummary).toHaveBeenCalledTimes(2);
    });

    it('sin fallo no hay banner', async () => {
        mocks.getInventorySummary.mockResolvedValue(SUMMARY_ROWS);
        await renderView();
        await waitFor(() => expect(within(kpiRegion()).getByText('80')).toBeInTheDocument());
        expect(screen.queryByText('inventory.list.errors.summaryFailed')).not.toBeInTheDocument();
    });
});

describe('ProductManagementView — chips mientras carga el resumen (W2)', () => {
    it('"Todos" muestra guion (no 0) hasta que llega el resumen, y luego el conteo real', async () => {
        let resolve!: (rows: P[]) => void;
        mocks.getInventorySummary.mockReturnValue(new Promise<P[]>(r => { resolve = r; }));
        await renderView();
        const all = screen.getByRole('button', { name: /inventory\.list\.chips\.all/ });
        expect(all).toHaveTextContent('—');
        expect(all.textContent).not.toMatch(/\d/);

        resolve(SUMMARY_ROWS);
        await waitFor(() => expect(screen.getByRole('button', { name: /inventory\.list\.chips\.all/ })).toHaveTextContent('2'));
    });
});

describe('ProductManagementView — pagina fuera de rango (W3)', () => {
    const paged = (total: number) => {
        mocks.getProducts.mockImplementation((page: number) =>
            Promise.resolve(page * 25 - 24 > total ? { data: [], count: total } : { data: [product()], count: total }));
    };

    it('?page=99 con 60 lotes se ajusta a la ultima pagina (3) con replace, sin ensuciar el historial', async () => {
        paged(60);
        render(<MemoryRouter initialEntries={['/inventario?page=99']}><ProductManagementView /><Location /></MemoryRouter>);

        await waitFor(() => expect(loc()).toBe('?page=3'));
        expect(screen.getByTestId('navtype')).toHaveTextContent('REPLACE');
        await waitFor(() => expect(screen.getAllByText('Aguacate Hass').length).toBeGreaterThan(0));
    });

    it('sin resultados (0 lotes) una pagina vieja vuelve a la 1 y la URL queda limpia', async () => {
        paged(0);
        render(<MemoryRouter initialEntries={['/inventario?page=4']}><ProductManagementView /><Location /></MemoryRouter>);
        await waitFor(() => expect(loc()).toBe(''));
    });

    it('una pagina valida no se toca', async () => {
        paged(60);
        render(<MemoryRouter initialEntries={['/inventario?page=2']}><ProductManagementView /><Location /></MemoryRouter>);
        await waitFor(() => expect(screen.getAllByText('Aguacate Hass').length).toBeGreaterThan(0));
        expect(loc()).toBe('?page=2');
        expect(screen.getByTestId('navtype')).toHaveTextContent('POP');
    });
});

describe('ProductManagementView — categoria invalida en la URL (S1)', () => {
    const optionsOf = () => mocks.getProducts.mock.calls.map(c => c[6] as { categoryId?: string });

    it('un cat que no es uuid ni "baja" cae a Todos y NUNCA llega a .eq(category_id)', async () => {
        mocks.getInventorySummary.mockResolvedValue(SUMMARY_ROWS);
        mocks.getCategories.mockResolvedValue(CATEGORIES);
        await renderView([product()], '/inventario?cat=garbage');

        await waitFor(() => expect(screen.getByRole('button', { name: /inventory\.list\.chips\.all/ })).toHaveAttribute('aria-pressed', 'true'));
        expect(optionsOf().length).toBeGreaterThan(0);
        for (const o of optionsOf()) expect(o.categoryId).toBeUndefined();
    });

    it('un uuid que no existe entre las categorias cae a Todos una vez cargadas las categorias', async () => {
        mocks.getInventorySummary.mockResolvedValue(SUMMARY_ROWS);
        mocks.getCategories.mockResolvedValue(CATEGORIES);
        await renderView([product()], `/inventario?cat=${CAT_GHOST}`);

        await waitFor(() => expect(screen.getByRole('button', { name: /inventory\.list\.chips\.all/ })).toHaveAttribute('aria-pressed', 'true'));
        await waitFor(() => expect(optionsOf().at(-1)?.categoryId).toBeUndefined());
    });

    it('un uuid de una categoria real se respeta (chip marcado y consulta filtrada)', async () => {
        mocks.getInventorySummary.mockResolvedValue(SUMMARY_ROWS);
        mocks.getCategories.mockResolvedValue(CATEGORIES);
        await renderView([product()], `/inventario?cat=${CAT_B}`);

        await waitFor(() => expect(screen.getByRole('button', { name: /Verduras/ })).toHaveAttribute('aria-pressed', 'true'));
        await waitFor(() => expect(optionsOf().at(-1)?.categoryId).toBe(CAT_B));
    });
});

describe('ProductManagementView — URL y KPIs a nivel contenedor (W5 / S2)', () => {
    beforeEach(() => {
        mocks.getInventorySummary.mockResolvedValue(SUMMARY_ROWS);
        mocks.getCategories.mockResolvedValue(CATEGORIES);
        mocks.getProducts.mockResolvedValue({ data: [product()], count: 60 });
    });
    const ready = async (url = '/inventario') => {
        render(<MemoryRouter initialEntries={[url]}><ProductManagementView /><Location /></MemoryRouter>);
        await waitFor(() => expect(within(kpiRegion()).getByText('80')).toBeInTheDocument());
        await screen.findByRole('button', { name: /Frutas/ });
    };

    it('elegir una categoria escribe `cat` en la URL, vuelve a la pagina 1 y consulta con ese category_id', async () => {
        await ready(`/inventario?page=2`);
        expect(loc()).toBe('?page=2');
        fireEvent.click(screen.getByRole('button', { name: /Verduras/ }));

        await waitFor(() => expect(loc()).toBe(`?cat=${CAT_B}`));
        await waitFor(() => expect(lastListCall()[0]).toBe(1));
        expect(lastListCall()[6]).toEqual(expect.objectContaining({ categoryId: CAT_B }));
        // volver a Todos quita `cat` (default omitido)
        fireEvent.click(screen.getByRole('button', { name: /inventory\.list\.chips\.all/ }));
        await waitFor(() => expect(loc()).toBe(''));
    });

    it('cambiar el orden escribe `orden` y vuelve a la pagina 1; el orden por defecto se omite', async () => {
        await ready('/inventario?page=2');
        fireEvent.change(screen.getByRole('combobox', { name: 'inventory.list.sort.label' }), { target: { value: 'mas-dias' } });
        await waitFor(() => expect(loc()).toBe('?orden=mas-dias'));
        expect(lastListCall()[6]).toEqual(expect.objectContaining({ sort: 'mas-dias' }));

        fireEvent.change(screen.getByRole('combobox', { name: 'inventory.list.sort.label' }), { target: { value: 'menos-stock' } });
        await waitFor(() => expect(loc()).toBe(''));
    });

    it('cambiar de pagina escribe `page` y conserva el resto de filtros', async () => {
        await ready(`/inventario?cat=${CAT_A}&orden=reciente`);
        fireEvent.click(screen.getByRole('button', { name: '2' }));
        await waitFor(() => expect(loc()).toBe(`?cat=${CAT_A}&orden=reciente&page=2`));
        await waitFor(() => expect(lastListCall()[0]).toBe(2));
    });

    it('buscar (con debounce) escribe `q`, vuelve a la pagina 1 y hace replace', async () => {
        await ready('/inventario?page=2');
        fireEvent.change(screen.getByRole('searchbox', { name: 'inventory.list.search.label' }), { target: { value: 'lim' } });
        await waitFor(() => expect(loc()).toBe('?q=lim'));
        expect(screen.getByTestId('navtype')).toHaveTextContent('REPLACE');
    });

    it('los KPIs y los conteos de los chips NO cambian con categoria, orden, busqueda ni pagina (resumen pedido una sola vez)', async () => {
        await ready();
        const before = kpiRegion().textContent;
        const chipsBefore = screen.getByRole('group', { name: 'inventory.list.chips.label' }).textContent;

        fireEvent.click(screen.getByRole('button', { name: /Verduras/ }));
        await waitFor(() => expect(loc()).toContain('cat='));
        fireEvent.change(screen.getByRole('combobox', { name: 'inventory.list.sort.label' }), { target: { value: 'reciente' } });
        await waitFor(() => expect(loc()).toContain('orden=reciente'));
        fireEvent.change(screen.getByRole('searchbox', { name: 'inventory.list.search.label' }), { target: { value: 'x' } });
        await waitFor(() => expect(loc()).toContain('q=x'));
        fireEvent.click(await screen.findByRole('button', { name: '2' }));
        await waitFor(() => expect(loc()).toContain('page=2'));

        expect(kpiRegion().textContent).toBe(before);
        expect(screen.getByRole('group', { name: 'inventory.list.chips.label' }).textContent).toBe(chipsBefore);
        expect(mocks.getInventorySummary).toHaveBeenCalledTimes(1);
    });

    it('no hay controles de filtros avanzados: solo busqueda, orden y chips; el servicio siempre recibe INITIAL_FILTERS', async () => {
        await ready();
        expect(screen.getAllByRole('combobox')).toHaveLength(1); // solo el orden
        expect(screen.getAllByRole('searchbox')).toHaveLength(1);
        expect(screen.queryByText(/filter|filtro/i)).not.toBeInTheDocument();
        expect(mocks.getProducts).toHaveBeenCalled();
        for (const call of mocks.getProducts.mock.calls) {
            expect(call[4]).toEqual({ category: '', caliber: '', brand: '', quality: '', shipmentNumber: '' });
        }
    });

    it('un resultado vacio (busqueda sin coincidencias) muestra el estado vacio pero conserva los KPIs', async () => {
        await ready();
        const before = kpiRegion().textContent;
        mocks.getProducts.mockResolvedValue({ data: [], count: 0 });
        fireEvent.change(screen.getByRole('searchbox', { name: 'inventory.list.search.label' }), { target: { value: 'zzz' } });

        expect(await screen.findByText('inventory.list.empty.title')).toBeInTheDocument();
        expect(kpiRegion().textContent).toBe(before);
        expect(within(kpiRegion()).getByText('80')).toBeInTheDocument();
    });
});
