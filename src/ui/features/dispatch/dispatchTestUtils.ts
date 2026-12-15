import type { OrderDTO } from '../../../services/orderService';

/** Mock de `react-i18next` para tests de componentes: `t` devuelve la key (+ opciones legibles). */
export const mockT = (key: string, opts?: Record<string, unknown>): string => {
    if (!opts) return key;
    const extra = Object.entries(opts).map(([k, v]) => `${k}=${String(v)}`).join(',');
    return `${key}|${extra}`;
};

export const i18nMock = () => ({ useTranslation: () => ({ t: mockT, i18n: { language: 'es' } }) });

interface OrderOverrides extends Partial<Omit<OrderDTO, 'customers'>> {
    customerName?: string;
    dispatcherName?: string | null;
    items?: { id: string; quantity: number; name: string }[];
}

/** Pedido de prueba con la forma que devuelve DISPATCH_SELECT. */
export const makeDispatchOrder = (over: OrderOverrides = {}): OrderDTO => {
    const { customerName = 'Alexis', dispatcherName = null, items, ...rest } = over;
    return {
        id: 'o-1',
        order_number: 'PED-20261203-0025',
        created_at: '2026-12-03T16:07:00.000Z',
        status: 'Approved',
        subtotal: 190, discount_type: null, discount_amount: 0, total_amount: 190,
        customer_id: 'c-1', seller_id: 's-1', handled_by: dispatcherName ? 'u-1' : null,
        customers: { id: 'c-1', business_name: customerName, phone: '7777-8888', address: 'Calle 1', municipality: 'Santa Tecla', department: 'La Libertad' },
        user_profiles: null,
        dispatcher: dispatcherName ? { full_name: dispatcherName } : null,
        order_items: (items ?? [{ id: 'i-1', quantity: 5, name: 'Aguacate Hass' }]).map(i => ({
            id: i.id, quantity: i.quantity, products: { id: `p-${i.id}`, name: i.name },
        })),
        ...rest,
    } as unknown as OrderDTO;
};
