import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FilterChips, type FilterChipOption } from '../../../components/FilterChips';
import { InputField } from '../../../components/InputField';
import { SIN_DEPARTAMENTO } from '../../../../utils/departamentoFiltro';
import type { EmpleadosResumen } from './empleadosResumen';

export type EstadoFiltro = 'activo' | 'inactivo' | 'liquidado' | 'todos';
export const DEPARTAMENTO_TODOS = 'todos';

interface Props {
    search: string;
    onSearchChange: (value: string) => void;
    estado: EstadoFiltro;
    onEstadoChange: (value: EstadoFiltro) => void;
    /** `'todos'`, un nombre del catalogo o `SIN_DEPARTAMENTO`. */
    departamento: string;
    onDepartamentoChange: (value: string) => void;
    catalogo: readonly string[];
    /** `null` mientras carga o si falló el resumen: solo se ofrece "Todos" (conteo "—"). */
    chips: EmpleadosResumen['chips'] | null;
}

const ESTADOS: { value: EstadoFiltro; labelKey: string }[] = [
    { value: 'activo', labelKey: 'estado_activos' },
    { value: 'inactivo', labelKey: 'estado_inactivos' },
    { value: 'liquidado', labelKey: 'estado_liquidados' },
    { value: 'todos', labelKey: 'estado_todos' },
];

type LooseT = (key: string, opts?: Record<string, unknown>) => string;

/** Busqueda, chips de departamento (con conteo segun Estado) y select de Estado (R7a). */
export const EmpleadosFiltros: React.FC<Props> = ({
    search, onSearchChange, estado, onEstadoChange, departamento, onDepartamentoChange, catalogo, chips,
}) => {
    const t = useTranslation().t as unknown as LooseT;
    const k = (key: string) => t(`empleados.lista.filtros.${key}`);

    const options = useMemo<FilterChipOption[]>(() => {
        const todos: FilterChipOption = { value: DEPARTAMENTO_TODOS, label: k('todos'), count: chips ? chips.todos : '—' };
        if (!chips) return [todos];
        const porDepto = catalogo
            // El chip seleccionado no desaparece aunque su conteo caiga a 0 al cambiar de Estado.
            .filter((nombre) => (chips.porDepartamento[nombre] ?? 0) > 0 || nombre === departamento)
            .map((nombre): FilterChipOption => ({ value: nombre, label: nombre, count: chips.porDepartamento[nombre] ?? 0 }));
        const sin: FilterChipOption[] = chips.sinDepartamento > 0 || departamento === SIN_DEPARTAMENTO
            ? [{ value: SIN_DEPARTAMENTO, label: k('sin_departamento'), count: chips.sinDepartamento }]
            : [];
        return [todos, ...porDepto, ...sin];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chips, catalogo, departamento, t]);

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <InputField
                    isSearch
                    placeholder={k('buscar')}
                    value={search}
                    onChange={(e) => onSearchChange(e.target.value)}
                    onClear={() => onSearchChange('')}
                    className="min-w-0 flex-1"
                />
                <select
                    aria-label={k('estado')}
                    value={estado}
                    onChange={(e) => onEstadoChange(e.target.value as EstadoFiltro)}
                    className="h-[42px] rounded-lg border border-border bg-surface-paper px-3 text-sm font-semibold text-heading focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                >
                    {ESTADOS.map((e) => <option key={e.value} value={e.value}>{k(e.labelKey)}</option>)}
                </select>
            </div>
            <div data-testid="empleados-chips-scroll" className="-mx-1 overflow-x-auto px-1 pb-1">
                <FilterChips
                    ariaLabel={k('departamento')}
                    options={options}
                    selected={departamento}
                    onChange={onDepartamentoChange}
                    className="w-max flex-nowrap sm:w-auto sm:flex-wrap"
                />
            </div>
        </div>
    );
};
