import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    rpc: vi.fn(),
    tenantId: { current: '11111111-1111-4111-8111-111111111111' },
}));

// La tienda publica usa SIEMPRE el cliente anon de tienda, nunca el cliente admin.
vi.mock('../config/storeSupabaseClient', () => ({ storeSupabase: { rpc: mocks.rpc } }));
vi.mock('../config/env', () => ({
    get STORE_TENANT_ID() {
        return mocks.tenantId.current;
    },
}));
vi.mock('../config/supabaseClient', () => {
    throw new Error('storeService NO debe importar el cliente admin');
});

import {
    listProducts,
    getProduct,
    createStoreOrder,
    createGuestOrder,
    getStoreWhatsapp,
    getMyAccount,
    listMyOrders,
    toCustomerStatus,
    getProductsByKeys,
    StoreError,
} from './storeService';

const ROW = {
    product_key: 'abc123',
    name: 'Manzana Fuji',
    caliber: '80',
    quality: 'Primera',
    price: '12.50',
    image_url: 'https://cdn/x.webp',
    availability: 'Disponible',
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.tenantId.current = '11111111-1111-4111-8111-111111111111';
});

describe('storeService.listProducts', () => {
    it('llama al RPC anon con el tenant del entorno y mapea a camelCase (precio numerico)', async () => {
        mocks.rpc.mockResolvedValue({ data: [ROW], error: null });

        const result = await listProducts();

        expect(mocks.rpc).toHaveBeenCalledWith('store_list_products', {
            p_tenant_id: '11111111-1111-4111-8111-111111111111',
            p_search: null,
            p_limit: 48,
            p_offset: 0,
        });
        expect(result).toEqual([
            {
                productKey: 'abc123',
                name: 'Manzana Fuji',
                caliber: '80',
                quality: 'Primera',
                price: 12.5,
                imageUrl: 'https://cdn/x.webp',
                availability: 'Disponible',
            },
        ]);
    });

    it('envia la busqueda recortada, limit y offset; busqueda vacia => null', async () => {
        mocks.rpc.mockResolvedValue({ data: [], error: null });

        await listProducts({ search: '  fuji ', limit: 6, offset: 12 });
        expect(mocks.rpc).toHaveBeenLastCalledWith('store_list_products', {
            p_tenant_id: '11111111-1111-4111-8111-111111111111',
            p_search: 'fuji',
            p_limit: 6,
            p_offset: 12,
        });

        await listProducts({ search: '   ' });
        expect(mocks.rpc).toHaveBeenLastCalledWith(
            'store_list_products',
            expect.objectContaining({ p_search: null }),
        );
    });

    it('imagen nula/vacia => imageUrl null; disponibilidad desconocida => Agotado (default seguro)', async () => {
        mocks.rpc.mockResolvedValue({
            data: [
                { ...ROW, image_url: null },
                { ...ROW, product_key: 'k2', image_url: '  ', availability: 'algo raro' },
                { ...ROW, product_key: 'k3', caliber: null, quality: null, availability: 'Agotado' },
            ],
            error: null,
        });

        const result = await listProducts();

        expect(result.map((p) => p.imageUrl)).toEqual([null, null, 'https://cdn/x.webp']);
        expect(result.map((p) => p.availability)).toEqual(['Disponible', 'Agotado', 'Agotado']);
        expect(result[2].caliber).toBeNull();
        expect(result[2].quality).toBeNull();
    });

    it('NUNCA propaga campos extra del RPC (stock, costo, lote): solo las columnas seguras', async () => {
        mocks.rpc.mockResolvedValue({
            data: [{ ...ROW, stock: 37, cost: 4.2, available_quantity: 37, id: 'lote-1', supplier: 'X' }],
            error: null,
        });

        const [product] = await listProducts();

        expect(Object.keys(product).sort()).toEqual(
            ['availability', 'caliber', 'imageUrl', 'name', 'price', 'productKey', 'quality'].sort(),
        );
        expect(product).not.toHaveProperty('stock');
        expect(product).not.toHaveProperty('cost');
    });

    it('sin VITE_STORE_TENANT_ID lanza StoreError store_unavailable y no llama al RPC', async () => {
        mocks.tenantId.current = '';

        await expect(listProducts()).rejects.toMatchObject({
            name: 'StoreError',
            i18nKey: 'store.errors.store_unavailable',
        });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('error del RPC => StoreError generico (no filtra el mensaje de la base)', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { message: 'relation "products" does not exist' } });

        const err = await listProducts().catch((e) => e);

        expect(err).toBeInstanceOf(StoreError);
        expect(err.i18nKey).toBe('store.errors.generic');
        expect(err.message).not.toContain('products');
    });

    it('si el RPC rechaza (red caida) tambien es StoreError generico', async () => {
        mocks.rpc.mockRejectedValue(new TypeError('Failed to fetch'));

        await expect(listProducts()).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });
    });
});

describe('storeService.getProduct', () => {
    it('devuelve el producto mapeado (store_get_product con tenant + key)', async () => {
        mocks.rpc.mockResolvedValue({ data: [ROW], error: null });

        const product = await getProduct('abc123');

        expect(mocks.rpc).toHaveBeenCalledWith('store_get_product', {
            p_tenant_id: '11111111-1111-4111-8111-111111111111',
            p_product_key: 'abc123',
        });
        expect(product).toMatchObject({ productKey: 'abc123', name: 'Manzana Fuji', price: 12.5 });
    });

    it('detalle inexistente (0 filas) => null', async () => {
        mocks.rpc.mockResolvedValue({ data: [], error: null });

        expect(await getProduct('nope')).toBeNull();
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
    });

    it('key vacia => null sin llamar al RPC', async () => {
        expect(await getProduct('  ')).toBeNull();
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('sin tenant => store_unavailable; error de RPC => generic', async () => {
        mocks.tenantId.current = '';
        await expect(getProduct('abc')).rejects.toMatchObject({ i18nKey: 'store.errors.store_unavailable' });

        mocks.tenantId.current = '11111111-1111-4111-8111-111111111111';
        mocks.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
        await expect(getProduct('abc')).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });
    });
});

describe('storeService.createStoreOrder', () => {
    const OK_ROW = { order_id: 'ord-1', order_number: 'PED-20261208-0007', total: '64.00' };
    const ITEMS = [
        { productKey: 'key-1', quantity: 5 },
        { productKey: 'key-2', quantity: 2 },
    ];

    it('llama store_create_order con SOLO product_key/quantity y mapea el resultado (total numerico)', async () => {
        mocks.rpc.mockResolvedValue({ data: [OK_ROW], error: null });

        const result = await createStoreOrder(ITEMS, 'entregar por la tarde');

        expect(mocks.rpc).toHaveBeenCalledWith('store_create_order', {
            p_items: [
                { product_key: 'key-1', quantity: 5 },
                { product_key: 'key-2', quantity: 2 },
            ],
            p_notes: 'entregar por la tarde',
        });
        expect(result).toEqual({ orderId: 'ord-1', orderNumber: 'PED-20261208-0007', total: 64 });
    });

    it('NUNCA envia precio, tenant, cliente ni vendedor aunque el llamador los cuele', async () => {
        mocks.rpc.mockResolvedValue({ data: [OK_ROW], error: null });
        const sneaky = [
            { productKey: 'key-1', quantity: 1, price: 0.01, unit_price: 0.01, tenant_id: 't', customer_id: 'c', seller_id: 's' },
        ] as unknown as Parameters<typeof createStoreOrder>[0];

        await createStoreOrder(sneaky);

        const payload = mocks.rpc.mock.calls[0][1] as { p_items: Record<string, unknown>[] };
        expect(Object.keys(payload.p_items[0]).sort()).toEqual(['product_key', 'quantity']);
        expect(Object.keys(payload).sort()).toEqual(['p_items', 'p_notes']);
    });

    it('no depende de VITE_STORE_TENANT_ID (el tenant lo deriva el servidor) y acepta fila unica', async () => {
        mocks.tenantId.current = '';
        mocks.rpc.mockResolvedValue({ data: OK_ROW, error: null });

        await expect(createStoreOrder([ITEMS[0]])).resolves.toMatchObject({ orderId: 'ord-1' });
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
    });

    it('notas recortadas; vacias o en blanco => null', async () => {
        mocks.rpc.mockResolvedValue({ data: [OK_ROW], error: null });

        await createStoreOrder([ITEMS[0]], '  hola  ');
        expect(mocks.rpc).toHaveBeenLastCalledWith('store_create_order', expect.objectContaining({ p_notes: 'hola' }));

        await createStoreOrder([ITEMS[0]], '   ');
        expect(mocks.rpc).toHaveBeenLastCalledWith('store_create_order', expect.objectContaining({ p_notes: null }));

        await createStoreOrder([ITEMS[0]]);
        expect(mocks.rpc).toHaveBeenLastCalledWith('store_create_order', expect.objectContaining({ p_notes: null }));
    });

    it('carrito vacio => invalid_items sin llamar al RPC', async () => {
        await expect(createStoreOrder([])).rejects.toMatchObject({ i18nKey: 'store.errors.invalid_items' });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, Number.NaN, 501])('cantidad %s => invalid_quantity sin llamar al RPC', async (quantity) => {
        await expect(createStoreOrder([{ productKey: 'k', quantity }])).rejects.toMatchObject({
            i18nKey: 'store.errors.invalid_quantity',
        });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('mas de 30 items => too_many_items sin llamar al RPC; 30 pasan', async () => {
        const many = (n: number) => Array.from({ length: n }, (_, i) => ({ productKey: `k${i}`, quantity: 1 }));
        await expect(createStoreOrder(many(31))).rejects.toMatchObject({ i18nKey: 'store.errors.too_many_items' });
        expect(mocks.rpc).not.toHaveBeenCalled();

        mocks.rpc.mockResolvedValue({ data: [OK_ROW], error: null });
        await expect(createStoreOrder(many(30))).resolves.toMatchObject({ orderId: 'ord-1' });
    });

    it('product_key vacia => invalid_items sin llamar al RPC', async () => {
        await expect(createStoreOrder([{ productKey: '  ', quantity: 1 }])).rejects.toMatchObject({
            i18nKey: 'store.errors.invalid_items',
        });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it.each([
        ['SW002', 'store.errors.product_unavailable'],
        ['SW003', 'store.errors.invalid_quantity'],
        ['SW004', 'store.errors.too_many_items'],
        ['SW005', 'store.errors.invalid_items'],
        ['SW006', 'store.errors.too_many_pending'],
        ['SW007', 'store.errors.email_unconfirmed'],
        ['SW008', 'store.errors.store_unavailable'],
        ['42501', 'store.errors.auth_required'],
    ])('codigo %s del servidor => %s (sin filtrar el mensaje de la base)', async (code, key) => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code, message: 'mensaje interno de la base', details: null, hint: null } });

        const err = await createStoreOrder([ITEMS[0]]).catch((e) => e);

        expect(err).toBeInstanceOf(StoreError);
        expect(err.i18nKey).toBe(key);
        expect(err.message).toBe(key);
        expect(err.message).not.toContain('base');
    });

    it('SW001 (stock insuficiente) => insufficient_availability con el nombre del producto y SIN cantidades', async () => {
        mocks.rpc.mockResolvedValue({
            data: null,
            error: {
                code: 'SW001',
                message: 'No hay suficiente disponibilidad de Manzana Fuji, probá con una cantidad menor',
                details: 'Manzana Fuji',
                hint: null,
            },
        });

        const err = await createStoreOrder([ITEMS[0]]).catch((e) => e);

        expect(err.i18nKey).toBe('store.errors.insufficient_availability');
        expect(err.productName).toBe('Manzana Fuji');
        expect(JSON.stringify({ message: err.message, key: err.i18nKey, name: err.productName })).not.toMatch(/\d/);
    });

    it('SW001 sin detalle => insufficient_availability sin nombre (undefined, no revienta)', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'SW001', message: 'x', details: null, hint: null } });

        const err = await createStoreOrder([ITEMS[0]]).catch((e) => e);

        expect(err.i18nKey).toBe('store.errors.insufficient_availability');
        expect(err.productName).toBeUndefined();
    });

    it('error desconocido, red caida o respuesta vacia => generic', async () => {
        mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'boom' } });
        await expect(createStoreOrder([ITEMS[0]])).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });

        mocks.rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await expect(createStoreOrder([ITEMS[0]])).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });

        mocks.rpc.mockResolvedValueOnce({ data: [], error: null });
        await expect(createStoreOrder([ITEMS[0]])).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });
    });
});

describe('storeService.getMyAccount', () => {
    it('llama store_get_my_account sin args y mapea a camelCase', async () => {
        mocks.rpc.mockResolvedValue({
            data: [
                {
                    contact_name: 'Ana Perez',
                    phone: '70001111',
                    address: 'Calle 1',
                    department: 'San Salvador',
                    municipality: 'Soyapango',
                    email: 'ana@x.com',
                },
            ],
            error: null,
        });

        const acc = await getMyAccount();

        expect(mocks.rpc).toHaveBeenCalledWith('store_get_my_account');
        expect(acc).toEqual({
            contactName: 'Ana Perez',
            phone: '70001111',
            address: 'Calle 1',
            department: 'San Salvador',
            municipality: 'Soyapango',
            email: 'ana@x.com',
        });
    });

    it('sin fila => null; campos nulos se normalizan a null', async () => {
        mocks.rpc.mockResolvedValueOnce({ data: [], error: null });
        expect(await getMyAccount()).toBeNull();

        mocks.rpc.mockResolvedValueOnce({ data: [{ contact_name: null, email: 'b@x.com' }], error: null });
        expect(await getMyAccount()).toEqual({
            contactName: null,
            phone: null,
            address: null,
            department: null,
            municipality: null,
            email: 'b@x.com',
        });
    });

    it('42501 => auth_required; otro error o red caida => generic', async () => {
        mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'x' } });
        await expect(getMyAccount()).rejects.toMatchObject({ i18nKey: 'store.errors.auth_required' });

        mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'boom' } });
        await expect(getMyAccount()).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });

        mocks.rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await expect(getMyAccount()).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });
    });
});

describe('storeService.listMyOrders', () => {
    const ORDER_ROW = {
        order_number: 'PED-20261208-0001',
        status: 'Pending',
        total_amount: '37.50',
        created_at: '2026-12-08T10:00:00Z',
        items: [
            { name: 'Manzana Fuji', caliber: '80', quality: 'Primera', quantity: 3, unit_price: 12.5, total_price: 37.5 },
        ],
    };

    it('llama store_list_my_orders y mapea pedidos e items (numericos)', async () => {
        mocks.rpc.mockResolvedValue({ data: [ORDER_ROW], error: null });

        const orders = await listMyOrders();

        expect(mocks.rpc).toHaveBeenCalledWith('store_list_my_orders');
        expect(orders).toEqual([
            {
                orderNumber: 'PED-20261208-0001',
                status: 'Pending',
                total: 37.5,
                createdAt: '2026-12-08T10:00:00Z',
                rejectionReason: null,
                id: null,
                customerStatus: 'received',
                awaitingConfirmation: true,
                items: [
                    { name: 'Manzana Fuji', caliber: '80', quality: 'Primera', quantity: 3, unitPrice: 12.5, lineTotal: 37.5, productKey: null },
                ],
            },
        ]);
    });

    it('forma NUEVA: toma order_id, customer_status, awaiting_confirmation y product_key del servidor', async () => {
        mocks.rpc.mockResolvedValueOnce({
            data: [
                {
                    ...ORDER_ROW,
                    order_id: 'ord-1',
                    status: 'Approved',
                    customer_status: 'in_preparation',
                    awaiting_confirmation: false,
                    items: [{ ...ORDER_ROW.items[0], product_key: 'abc123' }],
                },
            ],
            error: null,
        });
        const [o] = await listMyOrders();
        expect(o.id).toBe('ord-1');
        expect(o.customerStatus).toBe('in_preparation');
        expect(o.awaitingConfirmation).toBe(false);
        expect(o.items[0].productKey).toBe('abc123');
    });

    it('forma NUEVA: customer_status desconocido => unknown; awaiting_confirmation del servidor manda sobre el status crudo', async () => {
        mocks.rpc.mockResolvedValueOnce({
            data: [
                { ...ORDER_ROW, order_id: 'o-a', status: 'Pending', customer_status: 'algo_raro', awaiting_confirmation: false },
                { ...ORDER_ROW, order_id: 'o-b', status: 'Approved', customer_status: 'received', awaiting_confirmation: true },
            ],
            error: null,
        });
        const orders = await listMyOrders();
        expect(orders.map((o) => [o.customerStatus, o.awaitingConfirmation])).toEqual([
            ['unknown', false],
            ['received', true],
        ]);
    });

    it('forma VIEJA (sin columnas nuevas): cae al mapeo local y awaiting = status Pending', async () => {
        mocks.rpc.mockResolvedValueOnce({
            data: [
                { ...ORDER_ROW, order_number: 'V1', status: 'Approved' },
                { ...ORDER_ROW, order_number: 'V2', status: 'In Preparation' },
                { ...ORDER_ROW, order_number: 'V3', status: 'Pending' },
            ],
            error: null,
        });
        const orders = await listMyOrders();
        expect(orders.map((o) => [o.customerStatus, o.awaitingConfirmation, o.id])).toEqual([
            ['received', false, null],
            ['in_preparation', false, null],
            ['received', true, null],
        ]);
    });

    it('mapea rejection_reason (motivo del rechazo) y lo normaliza a null si falta o esta en blanco', async () => {
        mocks.rpc.mockResolvedValueOnce({
            data: [
                { ...ORDER_ROW, order_number: 'PED-R1', status: 'Cancelled', rejection_reason: 'Sin stock' },
                { ...ORDER_ROW, order_number: 'PED-R2', status: 'Cancelled', rejection_reason: '   ' },
                { ...ORDER_ROW, order_number: 'PED-R3', status: 'Cancelled', rejection_reason: null },
                { ...ORDER_ROW, order_number: 'PED-R4' },
            ],
            error: null,
        });
        const orders = await listMyOrders();
        expect(orders.map((o) => [o.orderNumber, o.rejectionReason])).toEqual([
            ['PED-R1', 'Sin stock'],
            ['PED-R2', null],
            ['PED-R3', null],
            ['PED-R4', null],
        ]);
    });

    it('items ausentes o malformados no rompen; lista vacia es []', async () => {
        mocks.rpc.mockResolvedValueOnce({
            data: [{ ...ORDER_ROW, order_number: 'PED-2', items: null }, { ...ORDER_ROW, order_number: 'PED-3', items: 'x' }],
            error: null,
        });
        const orders = await listMyOrders();
        expect(orders.map((o) => [o.orderNumber, o.items])).toEqual([
            ['PED-2', []],
            ['PED-3', []],
        ]);

        mocks.rpc.mockResolvedValueOnce({ data: [], error: null });
        expect(await listMyOrders()).toEqual([]);
    });

    it('errores => StoreError con clave i18n, sin filtrar el mensaje de la base', async () => {
        mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'forbidden' } });
        const err = await listMyOrders().catch((e) => e);
        expect(err).toBeInstanceOf(StoreError);
        expect(err.i18nKey).toBe('store.errors.auth_required');
        expect(err.message).not.toContain('forbidden');

        mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'boom' } });
        await expect(listMyOrders()).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });
    });
});

describe('storeService.createStoreOrder canal (E3.4)', () => {
    const ITEMS = [{ productKey: 'a', quantity: 2 }];
    const OK_ROW = { order_id: 'o1', order_number: 'PED-1', total: '10.00' };

    it('sin canal NO manda p_channel (llamada identica a C1)', async () => {
        mocks.rpc.mockResolvedValue({ data: [OK_ROW], error: null });
        await createStoreOrder(ITEMS, 'hola');
        expect(mocks.rpc).toHaveBeenCalledWith('store_create_order', {
            p_items: [{ product_key: 'a', quantity: 2 }],
            p_notes: 'hola',
        });
        expect(mocks.rpc.mock.calls[0][1]).not.toHaveProperty('p_channel');
    });

    it("con canal 'whatsapp' manda p_channel", async () => {
        mocks.rpc.mockResolvedValue({ data: [OK_ROW], error: null });
        await createStoreOrder(ITEMS, undefined, 'whatsapp');
        expect(mocks.rpc).toHaveBeenCalledWith('store_create_order', {
            p_items: [{ product_key: 'a', quantity: 2 }],
            p_notes: null,
            p_channel: 'whatsapp',
        });
    });

    it('SW009 => store.errors.invalid_channel', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'SW009', message: 'invalid_channel' } });
        await expect(createStoreOrder(ITEMS, undefined, 'whatsapp')).rejects.toMatchObject({
            i18nKey: 'store.errors.invalid_channel',
        });
    });
});

describe('storeService.getStoreWhatsapp (E3.4, WAS-03/04)', () => {
    it('llama store_get_public_config con el tenant y devuelve el numero', async () => {
        mocks.rpc.mockResolvedValue({ data: [{ whatsapp_number: '50377777777' }], error: null });
        await expect(getStoreWhatsapp()).resolves.toBe('50377777777');
        expect(mocks.rpc).toHaveBeenCalledWith('store_get_public_config', {
            p_tenant_id: '11111111-1111-4111-8111-111111111111',
        });
    });

    it('sin fila, numero nulo/vacio o formato raro => null', async () => {
        mocks.rpc.mockResolvedValue({ data: [], error: null });
        await expect(getStoreWhatsapp()).resolves.toBeNull();
        mocks.rpc.mockResolvedValue({ data: [{ whatsapp_number: null }], error: null });
        await expect(getStoreWhatsapp()).resolves.toBeNull();
        mocks.rpc.mockResolvedValue({ data: [{ whatsapp_number: '  ' }], error: null });
        await expect(getStoreWhatsapp()).resolves.toBeNull();
        mocks.rpc.mockResolvedValue({ data: [{ whatsapp_number: '77777777' }], error: null });
        await expect(getStoreWhatsapp()).resolves.toBeNull();
    });

    it('error del RPC o red caida => null (el boton queda oculto, nunca rompe)', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
        await expect(getStoreWhatsapp()).resolves.toBeNull();
        mocks.rpc.mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(getStoreWhatsapp()).resolves.toBeNull();
    });

    it('sin tenant => null y no llama al RPC', async () => {
        mocks.tenantId.current = '';
        await expect(getStoreWhatsapp()).resolves.toBeNull();
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
});

describe('storeService.createGuestOrder (E3.4, WAO-02/06; contrato Edge E.7)', () => {
    const INPUT = {
        name: 'Ana Perez',
        phone: '7777-7777',
        address: 'Col. Escalon, calle 3',
        notes: 'tocar timbre',
        items: [{ productKey: 'a', quantity: 2 }],
        turnstileToken: 'tok-1',
        companyWebsite: '',
    };
    const fetchMock = vi.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_SUPABASE_URL', 'https://proj.supabase.co');
        vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    const json = (status: number, body: unknown) =>
        Promise.resolve({ status, json: () => Promise.resolve(body) } as unknown as Response);

    it('POST a /functions/v1/store-guest-order con apikey + Bearer anon y el cuerpo del contrato', async () => {
        fetchMock.mockReturnValue(json(200, { ok: true, order_number: 'PED-9', total: 20 }));

        const res = await createGuestOrder(INPUT);

        expect(res).toEqual({ kind: 'ok', orderNumber: 'PED-9' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('https://proj.supabase.co/functions/v1/store-guest-order');
        expect(init.method).toBe('POST');
        expect(init.headers).toMatchObject({
            apikey: 'anon-key',
            Authorization: 'Bearer anon-key',
            'Content-Type': 'application/json',
        });
        expect(init.signal).toBeInstanceOf(AbortSignal);
        expect(JSON.parse(init.body)).toEqual({
            name: 'Ana Perez',
            phone: '50377777777',
            address: 'Col. Escalon, calle 3',
            notes: 'tocar timbre',
            items: [{ product_key: 'a', quantity: 2 }],
            turnstile_token: 'tok-1',
            company_website: '',
        });
    });

    it('notes vacias => se omiten (no se manda cadena vacia)', async () => {
        fetchMock.mockReturnValue(json(200, { ok: true, order_number: 'PED-9' }));
        await createGuestOrder({ ...INPUT, notes: '   ' });
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('notes');
    });

    it('clasifica con classifyGuestOrderResult: 422 => business, 429 guest_rate_limited => degraded', async () => {
        fetchMock.mockReturnValueOnce(json(422, { ok: false, code: 'invalid_phone', message: 'x' }));
        await expect(createGuestOrder(INPUT)).resolves.toEqual({
            kind: 'business',
            i18nKey: 'store.whatsapp.errors.invalid_phone',
        });
        fetchMock.mockReturnValueOnce(json(429, { ok: false, code: 'guest_rate_limited', message: 'x' }));
        await expect(createGuestOrder(INPUT)).resolves.toEqual({ kind: 'degraded' });
    });

    it('red caida o respuesta no-JSON => degraded', async () => {
        fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await expect(createGuestOrder(INPUT)).resolves.toEqual({ kind: 'degraded' });
        fetchMock.mockReturnValueOnce(
            Promise.resolve({ status: 502, json: () => Promise.reject(new SyntaxError('Unexpected token <')) }),
        );
        await expect(createGuestOrder(INPUT)).resolves.toEqual({ kind: 'degraded' });
    });

    it('timeout de 12 s aborta el fetch => degraded', async () => {
        vi.useFakeTimers();
        fetchMock.mockImplementation(
            (_url: string, init: { signal: AbortSignal }) =>
                new Promise((_resolve, reject) => {
                    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
                }),
        );
        const pending = createGuestOrder(INPUT);
        await vi.advanceTimersByTimeAsync(11_999);
        expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(2);
        await expect(pending).resolves.toEqual({ kind: 'degraded' });
        expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    });

    it('telefono invalido => business invalid_phone SIN llamar a la Edge Function', async () => {
        await expect(createGuestOrder({ ...INPUT, phone: '5777-7777' })).resolves.toEqual({
            kind: 'business',
            i18nKey: 'store.whatsapp.errors.invalid_phone',
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('carrito invalido (vacio) => business invalid_items sin fetch', async () => {
        await expect(createGuestOrder({ ...INPUT, items: [] })).resolves.toEqual({
            kind: 'business',
            i18nKey: 'store.errors.invalid_items',
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sin VITE_SUPABASE_URL => degraded sin fetch', async () => {
        vi.stubEnv('VITE_SUPABASE_URL', '');
        await expect(createGuestOrder(INPUT)).resolves.toEqual({ kind: 'degraded' });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('storeService.toCustomerStatus', () => {
    it.each([
        ['Pending', 'received'],
        ['Approved', 'received'],
        ['In Preparation', 'in_preparation'],
        ['Delivered', 'delivered'],
        ['Cancelled', 'cancelled'],
        ['Rejected', 'cancelled'],
    ])('%s => %s', (raw, expected) => {
        expect(toCustomerStatus(raw)).toBe(expected);
    });

    it('Draft, vacio o desconocido => unknown (nunca el valor crudo)', () => {
        expect(toCustomerStatus('Draft')).toBe('unknown');
        expect(toCustomerStatus('')).toBe('unknown');
        expect(toCustomerStatus('InPreparation')).toBe('unknown');
    });
});

describe('storeService.getProductsByKeys', () => {
    it('un solo request anon con tenant y keys; mapea a StoreProduct (precio numerico)', async () => {
        mocks.rpc.mockResolvedValue({
            data: [ROW, { ...ROW, product_key: 'def456', name: 'Pera', price: 3, availability: 'Agotado' }],
            error: null,
        });
        const res = await getProductsByKeys(['abc123', 'def456']);
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
        expect(mocks.rpc).toHaveBeenCalledWith('store_get_products_by_keys', {
            p_tenant_id: '11111111-1111-4111-8111-111111111111',
            p_keys: ['abc123', 'def456'],
        });
        expect(res).toEqual([
            { productKey: 'abc123', name: 'Manzana Fuji', caliber: '80', quality: 'Primera', price: 12.5, imageUrl: 'https://cdn/x.webp', availability: 'Disponible' },
            { productKey: 'def456', name: 'Pera', caliber: '80', quality: 'Primera', price: 3, imageUrl: 'https://cdn/x.webp', availability: 'Agotado' },
        ]);
    });

    it('recorta, deduplica y descarta keys vacias antes de llamar', async () => {
        mocks.rpc.mockResolvedValue({ data: [ROW], error: null });
        await getProductsByKeys([' abc123 ', 'abc123', '', '   ']);
        expect(mocks.rpc).toHaveBeenCalledWith('store_get_products_by_keys', expect.objectContaining({ p_keys: ['abc123'] }));
    });

    it('sin keys utiles no llama al RPC y devuelve lista vacia', async () => {
        expect(await getProductsByKeys(['', '  '])).toEqual([]);
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('mas de 30 keys distintas: too_many_items sin llamar al RPC; exactamente 30 si llama', async () => {
        const keys = Array.from({ length: 31 }, (_, i) => `k${i}`);
        await expect(getProductsByKeys(keys)).rejects.toMatchObject({ i18nKey: 'store.errors.too_many_items' });
        expect(mocks.rpc).not.toHaveBeenCalled();
        mocks.rpc.mockResolvedValue({ data: [], error: null });
        await getProductsByKeys(keys.slice(0, 30));
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
    });

    it('error del RPC => StoreError generic; sin tenant => store_unavailable', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
        await expect(getProductsByKeys(['a'])).rejects.toMatchObject({ i18nKey: 'store.errors.generic' });
        mocks.tenantId.current = '';
        await expect(getProductsByKeys(['a'])).rejects.toMatchObject({ i18nKey: 'store.errors.store_unavailable' });
    });
});
