import { describe, it, expect } from 'vitest';
import { HOME_LINKS, orderDetailLink } from './homeLinks';
import { ORDER_SALE_STATUSES, ORDER_STATUS } from '../../../../config/constants';

describe('homeLinks (I2)', () => {
    it('rutas fijas', () => {
        expect(HOME_LINKS).toEqual({
            porAprobar: '/pedidos?tab=por-aprobar',
            porPreparar: '/despacho',
            stockBajo: '/inventario',
            venderPrimero: '/inventario?orden=mas-dias',
            verPedidos: '/pedidos?tab=todos',
        });
    });
    it('detalle de pedido', () => {
        expect(orderDetailLink('abc-1')).toBe('/pedidos/abc-1');
        expect(orderDetailLink('z')).toBe('/pedidos/z');
    });
});

describe('ORDER_SALE_STATUSES (D2)', () => {
    it('Approved | In Preparation | Delivered, sin Draft/Pending/Cancelled', () => {
        expect([...ORDER_SALE_STATUSES]).toEqual([ORDER_STATUS.APPROVED, ORDER_STATUS.IN_PREPARATION, ORDER_STATUS.DELIVERED]);
    });
});
