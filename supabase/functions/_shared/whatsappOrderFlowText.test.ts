import { describe, expect, it } from 'vitest';
import {
    MAX_WHATSAPP_TEXT, TEXT, formatMoney, formatOptions, formatSummary, optionLabel,
} from './whatsappOrderFlowText.ts';
import type { CartItem, ProductOption } from './whatsappOrderFlow.ts';

const opt = (n: number, over: Partial<ProductOption> = {}): ProductOption => ({
    product_key: `k${n}`, name: 'Aguacate', caliber: `C${n}`, quality: 'Premium', sale_unit: 'caja', price: 12.5, available: 9, ...over,
});
const item = (n: number, quantity: number, over: Partial<CartItem> = {}): CartItem => ({
    product_key: `k${n}`, name: 'Aguacate', caliber: `C${n}`, quality: 'Premium', sale_unit: 'caja', price: 12.5, quantity, ...over,
});

describe('formatMoney / optionLabel', () => {
    it('dos decimales con $', () => {
        expect(formatMoney(12.5)).toBe('$12.50');
        expect(formatMoney(0)).toBe('$0.00');
    });
    it('etiqueta: nombre + calibre + calidad (omite nulos)', () => {
        expect(optionLabel({ name: 'Aguacate', caliber: 'C1', quality: 'Premium' })).toBe('Aguacate C1 Premium');
        expect(optionLabel({ name: 'Mango', caliber: null, quality: null })).toBe('Mango');
    });
});

describe('formatOptions', () => {
    it('lista numerada con "aprox." y la unidad del catalogo', () => {
        const t = formatOptions([opt(1), opt(2, { sale_unit: 'bolsa' })]);
        expect(t).toContain('1. Aguacate C1 Premium');
        expect(t).toContain('aprox. $12.50 por caja');
        expect(t).toContain('2. Aguacate C2 Premium');
        expect(t).toContain('por bolsa');
        expect(t).toMatch(/número/i);
    });
});

describe('formatSummary', () => {
    it('lineas con cantidad+unidad, precio aprox. y total aproximado', () => {
        const t = formatSummary([item(1, 1), item(2, 3)]);
        expect(t).toContain('1 caja');
        expect(t).toContain('3 cajas');
        expect(t).toContain('aprox. $12.50');
        expect(t).toContain('aprox. $37.50');
        expect(t).toContain('Total aproximado: $50.00');
        for (const k of ['CONFIRMAR', 'REINICIAR', 'SALIR']) expect(t).toContain(k);
    });
    it('30 lineas siguen por debajo del maximo de WhatsApp', () => {
        const items = Array.from({ length: 30 }, (_, i) => item(i, 500, { name: 'Aguacate Hass de exportacion extra grande' }));
        expect(formatSummary(items).length).toBeLessThan(MAX_WHATSAPP_TEXT);
        expect(MAX_WHATSAPP_TEXT).toBeLessThan(4096 + 1);
    });
});

describe('copy fijo (voseo) en un solo modulo', () => {
    it('frases normativas de los specs', () => {
        expect(TEXT.orderReceived('123')).toContain('¡Recibimos tu pedido N.º 123! ✅');
        expect(TEXT.orderReceived('123')).toContain('Lo vamos a revisar');
        expect(TEXT.storeOrderReceived('9')).toContain('¡Recibimos tu pedido N.º 9! ✅');
        expect(TEXT.storeNotFound).toContain('No encontramos el pedido');
        expect(TEXT.storeNotFound).toMatch(/contanos qué necesitás/);
        expect(TEXT.storeNoNumber).toMatch(/no quedó registrado/);
        expect(TEXT.storeNoNumber).toMatch(/te ayudamos a armarlo/);
        expect(TEXT.askMore).toMatch(/¿Algo más\?/);
    });
    it('toda la copia es voseo y cabe en un mensaje', () => {
        const samples = [
            TEXT.greetingNew, TEXT.greetingKnown('Ana'), TEXT.askUpdates, TEXT.askReminders, TEXT.exited, TEXT.apology,
            TEXT.askName, TEXT.askAddress, TEXT.noMatch, TEXT.invalidOption,
        ];
        for (const s of samples) {
            expect(s.length).toBeLessThan(MAX_WHATSAPP_TEXT);
            expect(s).not.toMatch(/\b(tú|puedes|quieres|escribe|dime)\b/i);
        }
    });
});
