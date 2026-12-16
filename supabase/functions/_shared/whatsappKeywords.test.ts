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
    it('null -> other', () => {
        expect(classifyKeyword(null)).toBe('other');
    });
});
