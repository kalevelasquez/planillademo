import { describe, expect, it } from 'vitest';
import { classifyKeyword, normalizeKeyword } from './whatsappKeywords.ts';

describe('normalizeKeyword', () => {
    it('recorta, quita acentos, mayusculas y puntuacion', () => {
        expect(normalizeKeyword('  Sí. ')).toBe('SI');
        expect(normalizeKeyword('¡baja!')).toBe('BAJA');
        expect(normalizeKeyword('Stop?!')).toBe('STOP');
    });
    it('colapsa espacios internos', () => {
        expect(normalizeKeyword('  cancelar   mi   pedido ')).toBe('CANCELAR MI PEDIDO');
    });
});

describe('classifyKeyword', () => {
    it.each(['BAJA', 'baja', 'Stop', 'PARAR', 'cancelar', ' Baja. ', '¡STOP!'])('%s es opt_out', (t) => {
        expect(classifyKeyword(t)).toBe('opt_out');
    });
    it.each(['SI', 'si', 'Sí', 'sí.', ' SÍ! '])('%s es opt_in_yes', (t) => {
        expect(classifyKeyword(t)).toBe('opt_in_yes');
    });
    it.each(['cancelar mi pedido', 'si quiero', 'dar de baja', 'hola', '', '   ', 'sin', 'baja por favor'])(
        '"%s" no coincide exacto -> other',
        (t) => {
            expect(classifyKeyword(t)).toBe('other');
        },
    );
    it.each(['NO', 'no', 'No.', ' ¡NO! '])('%s es no', (t) => {
        expect(classifyKeyword(t)).toBe('no');
    });
    it.each(['SALIR', 'salir', 'Salir.', ' ¡SALIR! '])('%s es exit (no es baja)', (t) => {
        expect(classifyKeyword(t)).toBe('exit');
    });
    it.each(['REINICIAR', 'reiniciar', 'Reiniciar!'])('%s es restart', (t) => {
        expect(classifyKeyword(t)).toBe('restart');
    });
    it.each(['CONFIRMAR', 'confirmar', 'Confirmar.', ' ¡CONFIRMAR! '])('%s es confirm', (t) => {
        expect(classifyKeyword(t)).toBe('confirm');
    });
    it.each(['salir ya', 'no gracias', 'confirmar pedido', 'reiniciar todo'])('"%s" no coincide exacto -> other', (t) => {
        expect(classifyKeyword(t)).toBe('other');
    });
    it('CANCELAR sigue siendo opt_out (no exit)', () => {
        expect(classifyKeyword('CANCELAR')).toBe('opt_out');
    });
    it('null -> other', () => {
        expect(classifyKeyword(null)).toBe('other');
    });
});
