import type { OrderDTO } from '../../../../services/orderService';

export const NOW = new Date('2026-01-01T12:00:00Z');

export const ALL_PERMS = { canApprove: true, canCancel: true, canDispatch: true, canDispatchEdit: true };

export const makeItem = (
    id: string,
    productId: string,
    quantity: number,
    available: number,
    over: { status?: string; name?: string; shipment?: string | null } = {}
) => ({
    id,
    order_id: 'o1',
    product_id: productId,
    quantity,
    unit_price: 2,
    total_price: quantity * 2,
    products: {
        id: productId,
        name: over.name ?? `Mango ${productId}`,
        brand: null,
        caliber: '12',
        quality: 'A',
        shipment_number: over.shipment === undefined ? 'L-77' : over.shipment,
        available_quantity: available,
        status: over.status ?? 'active',
    },
});

export const makeOrder = (over: Record<string, unknown> = {}): OrderDTO =>
    ({
        id: 'o1',
        order_number: 'PED-001',
        created_at: '2026-01-01T10:00:00Z',
        status: 'Pending',
        origin: 'web',
        channel: 'tienda',
        subtotal: 12.5,
        discount_type: null,
        discount_amount: 0,
        total_amount: 12.5,
        notes: undefined,
        customer_id: 'c1',
        seller_id: null,
        handled_by: null,
        customers: {
            id: 'c1', business_name: 'Tienda Ana', contact_name: 'Ana', phone: '50377771234',
            address: 'Calle 1 #2', municipality: 'Santa Tecla', department: 'La Libertad',
        },
        user_profiles: null,
        creator: null,
        order_items: [makeItem('i1', 'p1', 2, 10)],
        ...over,
    }) as unknown as OrderDTO;
