import { describe, it, expect } from 'vitest';
import { SIN_DEPARTAMENTO, clasificarDepartamento, pgrstInList } from './departamentoFiltro';

const CATALOGO = ['Bodega 4', 'Ventas', 'Administración'];

describe('clasificarDepartamento (D4: coincidencia exacta con el catalogo)', () => {
    it('un departamento del catalogo se devuelve tal cual', () => {
        expect(clasificarDepartamento('Bodega 4', CATALOGO)).toBe('Bodega 4');
        expect(clasificarDepartamento('Ventas', CATALOGO)).toBe('Ventas');
    });

    it('null, undefined y vacio caen en Sin departamento', () => {
        expect(clasificarDepartamento(null, CATALOGO)).toBe(SIN_DEPARTAMENTO);
        expect(clasificarDepartamento(undefined, CATALOGO)).toBe(SIN_DEPARTAMENTO);
        expect(clasificarDepartamento('', CATALOGO)).toBe(SIN_DEPARTAMENTO);
    });

    it('un departamento fuera del catalogo (Contabilidad) cae en Sin departamento', () => {
        expect(clasificarDepartamento('Contabilidad', CATALOGO)).toBe(SIN_DEPARTAMENTO);
    });

    it('la coincidencia es exacta: mayusculas o espacios distintos no coinciden', () => {
        expect(clasificarDepartamento('ventas', CATALOGO)).toBe(SIN_DEPARTAMENTO);
        expect(clasificarDepartamento('Ventas ', CATALOGO)).toBe(SIN_DEPARTAMENTO);
    });

    it('con catalogo vacio todo es Sin departamento', () => {
        expect(clasificarDepartamento('Ventas', [])).toBe(SIN_DEPARTAMENTO);
    });
});

describe('pgrstInList (lista para not.in.(...) de PostgREST)', () => {
    it('envuelve cada nombre entre comillas y los une con coma dentro de parentesis', () => {
        expect(pgrstInList(['Bodega 4', 'Ventas'])).toBe('("Bodega 4","Ventas")');
    });

    it('una coma dentro del nombre no parte la lista', () => {
        expect(pgrstInList(['Ventas, Retail', 'Bodega'])).toBe('("Ventas, Retail","Bodega")');
    });

    it('escapa comillas dobles y barras invertidas', () => {
        expect(pgrstInList(['Sala "A"'])).toBe('("Sala \\"A\\"")');
        expect(pgrstInList(['C:\\ruta'])).toBe('("C:\\\\ruta")');
    });

    it('el escape de barra va antes que el de comilla (una barra seguida de comilla)', () => {
        expect(pgrstInList(['a\\"b'])).toBe('("a\\\\\\"b")');
    });

    it('lista vacia produce parentesis vacios', () => {
        expect(pgrstInList([])).toBe('()');
    });
});
