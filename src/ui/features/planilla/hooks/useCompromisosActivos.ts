import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuincenasStore } from '../../../../store/quincenasStore';
import { anticiposService, type Anticipo } from '../../../../services/anticiposService';
import { descuentosService, type Descuento } from '../../../../services/descuentosService';
import { horasExtrasManualService, type HorasExtrasManualRow } from '../../../../services/horasExtrasManualService';
import { encontrarQuincenaActiva } from '../../../../utils/quincenaUtils';
import { Logger } from '../../../../utils/logger';

interface Compromisos {
    anticipos: Anticipo[];
    descuentos: Descuento[];
    horasExtras: HorasExtrasManualRow[];
}

const VACIOS: Compromisos = { anticipos: [], descuentos: [], horasExtras: [] };

export interface UseCompromisosActivos extends Compromisos {
    tieneCompromisos: boolean;
    /** Texto del aviso (items separados por " · " + disclaimer), listo para un Banner. */
    descripcion: string;
}

/**
 * US-ANT-07/US-DESC-06 (IMPL-83/84), IMPL-23 CA5: anticipos activos, descuentos activos y horas extra
 * ya confirmadas de la quincena activa de un empleado, para avisar antes de inactivarlo o liquidarlo.
 * Extraido de `EmpleadoDetailView` (R7a D10) para compartirlo con `DarDeBajaModal`. Solo consulta con
 * `enabled`; cada fuente que falla se registra y queda vacia sin tumbar a las otras.
 */
export function useCompromisosActivos(empleadoId: string | undefined, enabled: boolean): UseCompromisosActivos {
    const { t } = useTranslation();
    const { quincenas } = useQuincenasStore();
    const quincenaActivaId = useMemo(() => encontrarQuincenaActiva(quincenas)?.id, [quincenas]);
    const [loaded, setLoaded] = useState<Compromisos | null>(null);

    useEffect(() => {
        if (!enabled || !empleadoId) return;
        let cancelled = false;
        const log = (msg: string) => (err: unknown): never[] => {
            Logger.error(msg, { empleadoId }, err);
            return [];
        };
        Promise.all([
            anticiposService.getActivosPorEmpleado(empleadoId).catch(log('Error al verificar anticipos activos del empleado')),
            descuentosService.getActivosPorEmpleado(empleadoId).catch(log('Error al verificar descuentos activos del empleado')),
            quincenaActivaId
                ? horasExtrasManualService.getPorEmpleadoYQuincena(empleadoId, quincenaActivaId).catch(log('Error al verificar horas extra pendientes del empleado'))
                : Promise.resolve([] as HorasExtrasManualRow[]),
        ]).then(([anticipos, descuentos, horasExtras]) => {
            if (!cancelled) setLoaded({ anticipos, descuentos, horasExtras });
        });
        return () => { cancelled = true; setLoaded(null); };
    }, [enabled, empleadoId, quincenaActivaId]);

    const { anticipos, descuentos, horasExtras } = enabled && empleadoId && loaded ? loaded : VACIOS;
    const tieneCompromisos = anticipos.length > 0 || descuentos.length > 0 || horasExtras.length > 0;

    const descripcion = useMemo(() => [
        ...anticipos.map((a) => t('empleados.warning_item_anticipo', { vale: a.numero_vale, monto: (a.monto_total - a.monto_pagado).toFixed(2) })),
        ...descuentos.map((d) => d.monto_total !== null
            ? t('empleados.warning_item_descuento', { codigo: d.codigo, monto: (d.monto_total - d.monto_pagado).toFixed(2) })
            : t('empleados.warning_item_descuento_indefinido', { codigo: d.codigo })),
        ...(horasExtras.length > 0
            ? [t('empleados.warning_item_horas_extra', { monto: horasExtras.reduce((sum, h) => sum + h.monto_total, 0).toFixed(2) })]
            : []),
    ].join(' · ') + ' — ' + t('empleados.warning_compromisos_activos_disclaimer'), [anticipos, descuentos, horasExtras, t]);

    return { anticipos, descuentos, horasExtras, tieneCompromisos, descripcion };
}
