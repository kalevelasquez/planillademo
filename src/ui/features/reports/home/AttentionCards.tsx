import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { HomeBlock } from './HomeBlock';
import { HOME_LINKS } from './homeLinks';
import { Banner } from '../../../components/Banner';
import { Button } from '../../../components/Button';
import type { AttentionData, AttentionSource, AttentionState } from './useAttention';

interface AttentionCardProps {
    to: string;
    label: string;
    count: number;
    subtitle?: string;
}

const AttentionCard: React.FC<AttentionCardProps> = ({ to, label, count, subtitle }) => (
    <Link
        to={to}
        className="group flex items-center gap-3 rounded-lg border border-border bg-surface-paper p-4 transition-colors hover:border-primary/40 hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
    >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-text-tertiary">{label}</span>
            <span className="font-display text-3xl font-bold leading-tight text-heading">{count}</span>
            {subtitle && <span className="truncate text-xs text-text-secondary">{subtitle}</span>}
        </div>
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-text-tertiary transition-transform group-hover:translate-x-0.5" />
    </Link>
);

interface AttentionCardsProps {
    state: AttentionState;
}

const pendingSubtitle = (
    t: TFunction,
    pending: NonNullable<AttentionData['pending']>,
): string | undefined => {
    if (pending.ageDays === null) return undefined;
    const { ageDays, source } = pending;
    if (ageDays === 0) {
        return t(source === 'store' ? 'home.attention.pendingStoreToday'
            : source === 'whatsapp' ? 'home.attention.pendingWhatsappToday' : 'home.attention.pendingToday');
    }
    return t(source === 'store' ? 'home.attention.pendingStoreAge'
        : source === 'whatsapp' ? 'home.attention.pendingWhatsappAge' : 'home.attention.pendingAge', { count: ageDays });
};

const sourceLabel = (t: TFunction, source: AttentionSource): string =>
    source === 'pending' ? t('home.attention.pending.label')
        : source === 'approved' ? t('home.attention.approved.label') : t('home.attention.lowStock.label');

/**
 * "Requiere atencion": hasta 3 tarjetas-enlace; las de conteo 0 se ocultan y, si no queda ninguna (y ninguna fuente
 * fallo), "Todo al dia". Cada fuente falla por su cuenta: su aviso compacto con Reintentar convive con las tarjetas
 * cargadas; el error de bloque solo aparece si TODAS las fuentes habilitadas fallaron.
 */
export const AttentionCards: React.FC<AttentionCardsProps> = ({ state }) => {
    const { t, i18n } = useTranslation();
    const { data } = state;
    const status = data ? 'ready' : state.error ? 'error' : 'loading';

    const cards: React.ReactNode[] = [];
    if (data?.pending && data.pending.count > 0) {
        cards.push(
            <AttentionCard key="pending" to={HOME_LINKS.porAprobar} label={t('home.attention.pending.label')}
                count={data.pending.count} subtitle={pendingSubtitle(t, data.pending)} />,
        );
    }
    if (data?.approved && data.approved > 0) {
        cards.push(
            <AttentionCard key="approved" to={HOME_LINKS.porPreparar} label={t('home.attention.approved.label')}
                count={data.approved} subtitle={t('home.attention.approved.subtitle')} />,
        );
    }
    if (data?.lowStock && data.lowStock.count > 0) {
        cards.push(
            <AttentionCard key="lowStock" to={HOME_LINKS.stockBajo} label={t('home.attention.lowStock.label')}
                count={data.lowStock.count}
                subtitle={new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' }).format(data.lowStock.names)} />,
        );
    }

    return (
        <HomeBlock title={t('home.attention.title')} status={status} onRetry={() => state.retry()}>
            <div className="flex flex-col gap-3">
                {cards.length > 0 && <div className="grid grid-cols-1 gap-3 md:grid-cols-3">{cards}</div>}
                {cards.length === 0 && state.failed.length === 0 && (
                    <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-paper p-4">
                        <CheckCircle2 size={22} aria-hidden="true" className="shrink-0 text-success" />
                        <div className="flex flex-col">
                            <span className="font-semibold text-heading">{t('home.attention.allClear.title')}</span>
                            <span className="text-sm text-text-secondary">{t('home.attention.allClear.description')}</span>
                        </div>
                    </div>
                )}
                {state.failed.map(source => (
                    <Banner
                        key={source}
                        variant="error"
                        title={t('home.attention.sourceError', { label: sourceLabel(t, source) })}
                        action={<Button variant="outline-secondary" size="sm" onClick={() => state.retry(source)}>{t('home.error.retry')}</Button>}
                    />
                ))}
            </div>
        </HomeBlock>
    );
};
