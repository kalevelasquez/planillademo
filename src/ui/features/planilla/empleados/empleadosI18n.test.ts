import { describe, it, expect } from 'vitest';
import es from '../../../../../public/locales/es/common.json';
import en from '../../../../../public/locales/en/common.json';

type Tree = { [k: string]: string | Tree };

const listaEs = (es as unknown as { empleados: { lista: Tree } }).empleados.lista;
const listaEn = (en as unknown as { empleados: { lista: Tree } }).empleados.lista;

function flatten(tree: Tree, prefix = ''): Record<string, string> {
    return Object.entries(tree).reduce<Record<string, string>>((acc, [k, v]) => {
        const path = prefix ? `${prefix}.${k}` : k;
        return typeof v === 'string' ? { ...acc, [path]: v } : { ...acc, ...flatten(v, path) };
    }, {});
}

const flatEs = flatten(listaEs);
const flatEn = flatten(listaEn);

describe('empleados.lista — locales es/en (R7a)', () => {
    it('es y en definen exactamente las mismas claves', () => {
        expect(Object.keys(flatEn).sort()).toEqual(Object.keys(flatEs).sort());
    });

    it('el ingles es real: ninguna clave nueva usa el placeholder [EN]', () => {
        const conPlaceholder = Object.entries(flatEn).filter(([, v]) => v.includes('[EN]')).map(([k]) => k);
        expect(conPlaceholder).toEqual([]);
    });

    it('el encabezado es "Empleados" / "Employees" y el chip sin departamento esta traducido', () => {
        expect(flatEs.titulo).toBe('Empleados');
        expect(flatEn.titulo).toBe('Employees');
        expect(flatEs['filtros.sin_departamento']).toBe('Sin departamento');
        expect(flatEn['filtros.sin_departamento']).toBe('No department');
    });

    it.each(['kpis.fuera_de_planilla', 'kpis.y_mas', 'kpis.n_empleados'])('%s define plural one y other con {{count}} en ambos idiomas', (base) => {
        for (const flat of [flatEs, flatEn]) {
            expect(flat[`${base}_one`]).toContain('{{count}}');
            expect(flat[`${base}_other`]).toContain('{{count}}');
        }
    });

    it('las claves con variables conservan su interpolacion en ambos idiomas', () => {
        for (const flat of [flatEs, flatEn]) {
            expect(flat['fila.anticipo_activo']).toContain('{{monto}}');
            expect(flat['menu.trigger']).toContain('{{nombre}}');
            expect(flat['incidencia.titulo']).toContain('{{nombre}}');
            expect(flat['baja.titulo']).toContain('{{nombre}}');
        }
    });
});
