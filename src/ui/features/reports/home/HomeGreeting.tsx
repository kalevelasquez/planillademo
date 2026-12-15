import React from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../../../components/PageHeader';
import { formatSvClock12, formatSvDateLine, greetingFor, svHour12, svParts } from './homeTime';

interface HomeGreetingProps {
    /** Instante de referencia (saludo y fecha en hora SV, no la del navegador). */
    now: Date;
    /** Ultimo refresh EXITOSO de algun bloque; `null` si aun no hubo. */
    updatedAt: Date | null;
    fullName: string | null | undefined;
}

/** Encabezado del Inicio: fecha larga SV, saludo con el primer nombre y "Actualizado a la 1:16 p. m. - se actualiza solo". */
export const HomeGreeting: React.FC<HomeGreetingProps> = ({ now, updatedAt, fullName }) => {
    const { t, i18n } = useTranslation();
    const kind = greetingFor(svParts(now).hour);
    const firstName = fullName?.trim().split(/\s+/)[0] ?? '';
    const title = firstName ? t(`home.greeting.${kind}`, { name: firstName }) : t(`home.greeting.${kind}NoName`);

    return (
        <PageHeader
            eyebrow={formatSvDateLine(now, i18n.language)}
            title={title}
            actions={
                <p className="max-w-40 text-right text-xs text-text-secondary sm:max-w-none sm:text-sm">
                    {updatedAt && (
                        <>
                            <span>{t('home.updated', { count: svHour12(updatedAt), time: formatSvClock12(updatedAt, i18n.language) })}</span>
                            <span aria-hidden="true"> · </span>
                        </>
                    )}
                    <span>{t('home.autoRefresh')}</span>
                </p>
            }
        />
    );
};
