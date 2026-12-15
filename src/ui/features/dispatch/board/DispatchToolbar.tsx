import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InputField } from '../../../components/InputField';
import { SelectField } from '../../../components/SelectField';
import type { DispatcherOption } from '../useDispatcherOptions';
import type { DispatchOrden, DispatchParams } from '../dispatchParams';

export interface DispatchToolbarProps {
    q: string;
    despachador: string;
    desde: string;
    hasta: string;
    orden: DispatchOrden;
    dispatcherOptions: DispatcherOption[];
    /** Parche de parametros de URL; el contenedor los serializa. */
    onChange: (patch: Partial<DispatchParams>) => void;
    debounceMs?: number;
}

/**
 * Busqueda (con debounce), despachador, rango de fechas y orden. El texto vive en estado local para
 * no escribir la URL en cada tecla; el temporizador se arma en el handler (sin setState en efectos) y
 * un cambio EXTERNO de `q` (boton atras) se deriva durante el render.
 */
export const DispatchToolbar: React.FC<DispatchToolbarProps> = ({
    q, despachador, desde, hasta, orden, dispatcherOptions, onChange, debounceMs = 300,
}) => {
    const { t } = useTranslation();
    const [text, setText] = useState(q);
    const [syncedQ, setSyncedQ] = useState(q);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    if (q !== syncedQ) {
        setSyncedQ(q);
        setText(q);
    }

    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

    const onSearch = (value: string) => {
        setText(value);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => onChange({ q: value.trim() }), debounceMs);
    };

    return (
        <div className="flex flex-col gap-sm lg:flex-row lg:items-end">
            <InputField
                isSearch
                aria-label={t('dispatch.filters.search')}
                placeholder={t('dispatch.filters.search')}
                value={text}
                onChange={e => onSearch(e.target.value)}
                onClear={() => onSearch('')}
                className="min-w-0 flex-1"
            />
            <div className="grid grid-cols-2 gap-sm lg:flex lg:items-end">
                <InputField
                    id="dispatch-from"
                    mask="date"
                    label={t('dispatch.filters.from')}
                    value={desde}
                    max={hasta || undefined}
                    onChange={e => onChange({ desde: e.target.value })}
                />
                <InputField
                    id="dispatch-to"
                    mask="date"
                    label={t('dispatch.filters.to')}
                    value={hasta}
                    min={desde || undefined}
                    onChange={e => onChange({ hasta: e.target.value })}
                />
            </div>
            <div className="grid grid-cols-2 gap-sm lg:flex lg:items-end">
                <SelectField
                    aria-label={t('dispatch.filters.dispatcher')}
                    placeholder=""
                    value={despachador}
                    onChange={e => onChange({ despachador: e.target.value })}
                    options={[
                        { value: '', label: t('dispatch.filter_all_dispatchers') },
                        { value: 'none', label: t('dispatch.unassigned') },
                        ...dispatcherOptions.map(o => ({ value: o.id, label: o.name })),
                    ]}
                />
                <SelectField
                    aria-label={t('dispatch.filters.order')}
                    placeholder=""
                    value={orden}
                    onChange={e => onChange({ orden: e.target.value as DispatchOrden })}
                    options={[
                        { value: 'antiguos', label: t('dispatch.filters.oldestFirst') },
                        { value: 'recientes', label: t('dispatch.filters.newestFirst') },
                    ]}
                />
            </div>
        </div>
    );
};
