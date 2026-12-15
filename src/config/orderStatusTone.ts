/**
 * Fuente unica de la tonalidad visual de estados (rediseno R1, D11).
 * Los strings son LITERALES a proposito: Tailwind v4 solo genera las clases que aparecen
 * completas en el codigo fuente.
 */
export type StatusTone = 'pending' | 'approved' | 'preparing' | 'ok' | 'alert' | 'neutral';

export interface StatusToneClasses {
    bg: string;
    fg: string;
    border: string;
    /** Punto indicador. Es `bg-<token fg>` para cubrir `chipText.replace('text-', 'bg-')`. */
    dot: string;
}

export const STATUS_TONE_CLASSES: Record<StatusTone, StatusToneClasses> = {
    pending: { bg: 'bg-status-pending-bg', fg: 'text-status-pending-fg', border: 'border-status-pending-fg', dot: 'bg-status-pending-fg' },
    approved: { bg: 'bg-status-approved-bg', fg: 'text-status-approved-fg', border: 'border-status-approved-fg', dot: 'bg-status-approved-fg' },
    preparing: { bg: 'bg-status-preparing-bg', fg: 'text-status-preparing-fg', border: 'border-status-preparing-fg', dot: 'bg-status-preparing-fg' },
    ok: { bg: 'bg-status-ok-bg', fg: 'text-status-ok-fg', border: 'border-status-ok-fg', dot: 'bg-status-ok-fg' },
    alert: { bg: 'bg-status-alert-bg', fg: 'text-status-alert-fg', border: 'border-status-alert-fg', dot: 'bg-status-alert-fg' },
    neutral: { bg: 'bg-surface-soft', fg: 'text-text-secondary', border: 'border-border', dot: 'bg-text-secondary' },
};

const TONE_BY_STATUS: Record<string, StatusTone> = {
    pending: 'pending',
    approved: 'approved',
    'in preparation': 'preparing',
    delivered: 'ok',
    available: 'ok',
    cancelled: 'alert',
    alert: 'alert',
    draft: 'neutral',
};

/** Case-insensitive. Desconocido, vacio o nullish -> 'neutral' (nunca lanza). */
export function getOrderStatusTone(status?: string | null): StatusTone {
    if (!status) return 'neutral';
    return TONE_BY_STATUS[status.trim().toLowerCase()] ?? 'neutral';
}
