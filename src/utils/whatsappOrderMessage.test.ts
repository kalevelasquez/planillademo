import { describe, it, expect } from 'vitest';
import {
    buildWhatsAppOrderText,
    buildWhatsAppOrderUrl,
    buildWhatsAppChatUrl,
    buildWhatsAppOrder,
    type WhatsAppOrderLabels,
    type WhatsAppOrderInput,
} from './whatsappOrderMessage';

const labels: WhatsAppOrderLabels = {
    header: 'Hola, quiero hacer este pedido.',
    order: 'Pedido',
    total: (amount) => `Total estimado: ${amount} (sujeto a confirmación)`,
    name: 'Nombre',
    address: 'Dirección',
    more: (n) => `y ${n} productos más`,
};

const base: WhatsAppOrderInput = {
    orderNumber: 'PED-20261202-0012',
    items: [
        { name: 'Manzana Fuji', caliber: 'C1', quality: 'Primera', qty: 3 },
        { name: 'Pera', caliber: 'C2', quality: 'Segunda', qty: 2 },
    ],
    estimatedTotal: 64,
    name: 'Ana Pérez',
    address: 'Col. Escalón, calle 3',
};

describe('buildWhatsAppOrderText', () => {
    it('genera el formato E.8 exacto', () => {
        expect(buildWhatsAppOrderText(base, labels)).toBe(
            [
                'Hola, quiero hacer este pedido.',
                'Pedido: PED-20261202-0012',
                '- 3 x Manzana Fuji (C1, Primera)',
                '- 2 x Pera (C2, Segunda)',
                'Total estimado: $64.00 (sujeto a confirmación)',
                'Nombre: Ana Pérez',
                'Dirección: Col. Escalón, calle 3',
            ].join('\n'),
        );
    });

    it('sin numero de pedido (degradado) omite la linea Pedido', () => {
        const text = buildWhatsAppOrderText({ ...base, orderNumber: null }, labels);
        expect(text).not.toContain('Pedido:');
        expect(text).toContain('- 3 x Manzana Fuji (C1, Primera)');
        expect(text).toContain('Total estimado: $64.00');
    });

    it('sin calibre ni calidad no deja parentesis vacios; con uno solo muestra solo ese', () => {
        const text = buildWhatsAppOrderText(
            {
                ...base,
                items: [
                    { name: 'Mango', caliber: null, quality: null, qty: 1 },
                    { name: 'Piña', caliber: 'C3', quality: null, qty: 1 },
                ],
            },
            labels,
        );
        expect(text).toContain('- 1 x Mango\n');
        expect(text).toContain('- 1 x Piña (C3)');
        expect(text).not.toContain('()');
    });

    it('nunca contiene comillas dobles (ST-03), ni siquiera si vienen en los datos', () => {
        const text = buildWhatsAppOrderText(
            { ...base, name: 'Ana "la jefa"', address: 'Casa "azul"', items: [{ name: 'Sandía "mini"', caliber: null, quality: null, qty: 1 }] },
            labels,
        );
        expect(text).not.toContain('"');
        expect(text).toContain('Ana la jefa');
    });

    it('sin nombre/direccion omite esas lineas (cliente con cuenta sin datos)', () => {
        const text = buildWhatsAppOrderText({ ...base, name: null, address: null }, labels);
        expect(text).not.toContain('Nombre:');
        expect(text).not.toContain('Dirección:');
    });

    it('trunca la direccion a 150 caracteres', () => {
        const text = buildWhatsAppOrderText({ ...base, address: 'x'.repeat(400) }, labels);
        const line = text.split('\n').find((l) => l.startsWith('Dirección: '))!;
        expect(line.length).toBe('Dirección: '.length + 150);
    });
});

describe('buildWhatsAppOrderUrl', () => {
    it('arma https://wa.me/<digitos>?text=<encoded> con & # emojis y acentos codificados', () => {
        const url = buildWhatsAppOrderUrl('503 7777-7777', 'Pan & Café #1 🍎 ñ');
        expect(url.startsWith('https://wa.me/50377777777?text=')).toBe(true);
        const q = url.split('?text=')[1];
        expect(q).not.toMatch(/[&# ]/);
        expect(decodeURIComponent(q)).toBe('Pan & Café #1 🍎 ñ');
    });

    it('un texto corto no se modifica', () => {
        const text = buildWhatsAppOrderText(base, labels);
        const url = buildWhatsAppOrderUrl('50377777777', text);
        expect(decodeURIComponent(url.split('?text=')[1])).toBe(text);
    });
});

describe('truncado por largo de URL (WAO-04)', () => {
    const many: WhatsAppOrderInput = {
        ...base,
        items: Array.from({ length: 30 }, (_, i) => ({
            name: `Producto con un nombre bastante largo numero ${i + 1} ñandú & café`,
            caliber: 'Calibre grande',
            quality: 'Calidad extra premium',
            qty: 10 + i,
        })),
        address: 'D'.repeat(400),
    };

    it('30 items largos => URL <= 1800, con "y N productos más" y datos esenciales siempre presentes', () => {
        const { url, text, omitted } = buildWhatsAppOrder('50377777777', many, labels);
        expect(url.length).toBeLessThanOrEqual(1800);
        expect(omitted).toBeGreaterThan(0);
        expect(text).toContain(`y ${omitted} productos más`);
        expect(text).toContain('Hola, quiero hacer este pedido.');
        expect(text).toContain('PED-20261202-0012');
        expect(text).toContain('Total estimado: $64.00 (sujeto a confirmación)');
        expect(text).toContain('Nombre: Ana Pérez');
        expect(text).toContain('Dirección: ' + 'D'.repeat(150));
        expect(decodeURIComponent(url.split('?text=')[1])).toBe(text);
    });

    it('los items se conservan en orden (prefijo) y omitted + incluidos = total', () => {
        const { text, omitted } = buildWhatsAppOrder('50377777777', many, labels);
        const included = text.split('\n').filter((l) => l.startsWith('- ') && !l.startsWith('- y ')).length;
        expect(included + omitted).toBe(30);
        expect(text).toContain('numero 1 ');
        expect(text).not.toContain(`numero ${included + 1} `);
    });

    it('carrito chico: nada omitido ni linea "mas"', () => {
        const { text, omitted } = buildWhatsAppOrder('50377777777', base, labels);
        expect(omitted).toBe(0);
        expect(text).not.toContain('productos más');
    });

    it('respeta maxUrlLength personalizado', () => {
        const { url } = buildWhatsAppOrder('50377777777', many, labels, { maxUrlLength: 900 });
        expect(url.length).toBeLessThanOrEqual(900);
    });
});

describe('buildWhatsAppChatUrl', () => {
    it('arma el link directo https://wa.me/<digitos> sin parametro text', () => {
        expect(buildWhatsAppChatUrl('50377777777')).toBe('https://wa.me/50377777777');
    });

    it('conserva solo digitos (misma normalizacion que buildWhatsAppOrderUrl)', () => {
        expect(buildWhatsAppChatUrl('+503 7777-7777')).toBe('https://wa.me/50377777777');
    });
});
