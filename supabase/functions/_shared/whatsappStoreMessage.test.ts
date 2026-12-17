import { describe, expect, it } from 'vitest';
import { parseStoreMessage } from './whatsappStoreMessage.ts';

describe('parseStoreMessage', () => {
    it.each([
        ['Hola! Pedido: 123', '123'],
        ['pedido:45', '45'],
        ['PEDIDO : 7', '7'],
        ['Pedido #88', '88'],
        ['Pedido: #99', '99'],
        ['  Hola,   quiero confirmar.   Pedido:   1024   gracias!  ', '1024'],
        ['Pedido: 12\nGracias', '12'],
    ])('"%s" -> order %s', (body, number) => {
        expect(parseStoreMessage(body)).toEqual({ kind: 'order', number });
    });

    it.each(['Pedido', 'pedido:', 'Hola! Pedido: ', 'Pedido: sin numero', '¡Pedido!'])('"%s" -> store_no_number', (body) => {
        expect(parseStoreMessage(body)).toEqual({ kind: 'store_no_number' });
    });

    it.each(['hola', '', '   ', 'quiero hacer un pedido de aguacate', 'aguacate', 'mi pedido 123 no llegó'])('"%s" -> null', (body) => {
        expect(parseStoreMessage(body)).toBeNull();
    });

    it('null/undefined seguros', () => {
        expect(parseStoreMessage(null as unknown as string)).toBeNull();
    });

    it('limita la longitud del numero (no desborda)', () => {
        expect(parseStoreMessage('Pedido: 12345678901234567890')).toEqual({ kind: 'store_no_number' });
    });
});
