import { describe, it, expect } from 'vitest';
import { normalizeSvPhone, formatPhoneForDB, maskSvPhoneInput } from './phoneUtils';

// Tabla de fixtures LITERAL de design.md E.3 (identica a la autoverificacion SQL de E1.1).
describe('normalizeSvPhone (consistente con SQL normalize_sv_phone)', () => {
    it.each([
        ['7777-7777', '50377777777'],
        ['77777777', '50377777777'],
        ['+503 7777 7777', '50377777777'],
        ['503-7777-7777', '50377777777'],
        ['(503) 77777777', '50377777777'],
        ['2222 3333', '50322223333'],
        ['6123-4567', '50361234567'],
    ])('%s => %s', (input, expected) => {
        expect(normalizeSvPhone(input)).toBe(expected);
    });

    it.each([
        ['5777-7777 (empieza con 5)', '5777-7777'],
        ['7 digitos', '1234567'],
        ['9 digitos', '777777777'],
        ['prefijo 504', '50477777777'],
        ['503 + 7 digitos', '5031234567'],
        ['vacio', ''],
        ['texto', 'abc'],
    ])('NULL para %s', (_label, input) => {
        expect(normalizeSvPhone(input)).toBeNull();
    });

    it('formatPhoneForDB NO se toca: sigue aceptando 8 digitos que no empiezan con 2/6/7', () => {
        expect(formatPhoneForDB('5777-7777')).toBe('50357777777');
    });
});

describe('maskSvPhoneInput (mascara XXXX-XXXX del formulario de tienda)', () => {
    it.each([
        ['', ''],
        ['7', '7'],
        ['7777', '7777'],
        ['77771', '7777-1'],
        ['77777777', '7777-7777'],
        ['7777-7777', '7777-7777'],
        ['777777779999', '7777-7777'],
        ['abc7777x7777', '7777-7777'],
        ['+503 7777 7777', '7777-7777'],
        ['50377777777', '7777-7777'],
    ])('%s => %s', (input, expected) => {
        expect(maskSvPhoneInput(input)).toBe(expected);
    });
});
