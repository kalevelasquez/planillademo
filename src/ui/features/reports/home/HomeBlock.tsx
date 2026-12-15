import React from 'react';
import { useTranslation } from 'react-i18next';
import { Banner } from '../../../components/Banner';
import { Button } from '../../../components/Button';
import { Skeleton } from '../../../components/Skeleton';

export type HomeBlockStatus = 'loading' | 'error' | 'ready';

interface HomeBlockProps {
    title: string;
    status: HomeBlockStatus;
    onRetry: () => void;
    /** Alto del esqueleto de la primera carga. */
    skeletonClassName?: string;
    /** Un refetch fallo pero hay datos viejos visibles: aviso discreto (sin reemplazar el contenido). */
    staleError?: boolean;
    /** Controles a la derecha del titulo (p. ej. el selector de periodo). */
    actions?: React.ReactNode;
    className?: string;
    children: React.ReactNode;
}

/**
 * Envoltorio de un bloque del Inicio: titulo, Skeleton en la primera carga y error inline con reintentar.
 * Cada bloque falla y carga por su cuenta (no afecta a los demas).
 */
export const HomeBlock: React.FC<HomeBlockProps> = ({ title, status, onRetry, skeletonClassName = 'h-28', staleError = false, actions, className = '', children }) => {
    const { t } = useTranslation();
    return (
        <section aria-label={title} className={`flex flex-col gap-3 ${className}`}>
            <div className="flex items-center justify-between gap-3">
                <h2 className="text-[11px] font-semibold uppercase tracking-widest text-text-tertiary">{title}</h2>
                {actions}
            </div>
            {status === 'loading' && (
                <div data-testid="home-skeleton">
                    <Skeleton className={`w-full ${skeletonClassName}`} />
                </div>
            )}
            {status === 'error' && (
                <Banner
                    variant="error"
                    title={t('home.error.title')}
                    action={<Button variant="outline-secondary" size="sm" onClick={onRetry}>{t('home.error.retry')}</Button>}
                />
            )}
            {status === 'ready' && staleError && (
                <p role="status" className="text-xs text-text-secondary">{t('home.error.stale')}</p>
            )}
            {status === 'ready' && children}
        </section>
    );
};
