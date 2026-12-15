import React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle } from 'lucide-react';
import { StatCard } from '../../../components/StatCard';
import { Button } from '../../../components/Button';
import { fmtSueldo } from '../../../../utils/sueldoUtils';
import type { EmpleadosResumen } from './empleadosResumen';
import type { AnticiposResumen } from './anticiposResumen';

const MAX_NOMBRES_DEPARTAMENTO = 5;
const SIN_DATO = '—';

interface Props {
    resumen: EmpleadosResumen | null;
    anticipos: AnticiposResumen | null;
    resumenError: boolean;
    anticiposError: boolean;
    isLoading: boolean;
    onRetry: () => void;
}

type LooseT = (key: string, opts?: Record<string, unknown>) => string;

/** 4 KPIs de la lista (R7a): un origen caido muestra "—" (nunca 0) y ofrece reintentar. */
export const EmpleadosKpis: React.FC<Props> = ({ resumen, anticipos, resumenError, anticiposError, isLoading, onRetry }) => {
    const t = useTranslation().t as unknown as LooseT;
    const k = (key: string, opts?: Record<string, unknown>) => t(`empleados.lista.kpis.${key}`, opts);

    const departamentosHint = (): string | undefined => {
        const nombres = resumen?.departamentosActivos ?? [];
        if (nombres.length === 0) return undefined;
        const visibles = nombres.slice(0, MAX_NOMBRES_DEPARTAMENTO).join(', ');
        const extra = nombres.length - MAX_NOMBRES_DEPARTAMENTO;
        return extra > 0 ? `${visibles} ${k('y_mas', { count: extra })}` : visibles;
    };

    const enPlanillaHint = resumen
        ? (resumen.fueraDePlanilla === 0 ? k('todos_activos') : k('fuera_de_planilla', { count: resumen.fueraDePlanilla }))
        : undefined;

    return (
        <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label={k('en_planilla')} value={resumen ? resumen.enPlanilla : SIN_DATO} hint={enPlanillaHint} />
                <StatCard label={k('por_departamento')} value={resumen ? resumen.departamentosActivos.length : SIN_DATO} hint={resumen ? departamentosHint() : undefined} />
                <StatCard
                    label={k('anticipos_activos')}
                    value={anticipos ? fmtSueldo(anticipos.saldoTotal) : SIN_DATO}
                    hint={anticipos ? k('n_empleados', { count: anticipos.empleados }) : undefined}
                />
                <StatCard label={k('nuevos')} value={resumen ? resumen.nuevosMes : SIN_DATO} hint={resumen ? k('ingresaron_este_mes') : undefined} />
            </div>
            {!isLoading && (resumenError || anticiposError) && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-error/20 bg-error/5 px-3 py-2">
                    <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-error">
                        <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
                        <span className="truncate">{k('error')}</span>
                    </span>
                    <Button variant="secondary" onClick={onRetry} className="h-7 shrink-0 px-2 text-[12px]">{t('common.retry')}</Button>
                </div>
            )}
        </div>
    );
};
