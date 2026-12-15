import React from 'react';
import { STATUS_TONE_CLASSES, type StatusTone } from '../../config/orderStatusTone';

export type BadgeVariant =
    | 'success' | 'warning' | 'error' | 'info' | 'accent' | 'delivered' | 'primary'
    | StatusTone | 'whatsapp' | 'web';

export interface BadgeProps {
    variant: BadgeVariant;
    label: string;
    dot?: boolean;
    className?: string;
}

// Clases LITERALES (Tailwind v4 solo genera strings completos).
const variantStyles: Record<BadgeVariant, string> = {
    success: 'bg-success/10 text-success',
    warning: 'bg-warning/10 text-warning',
    error: 'bg-error/10 text-error',
    info: 'bg-info/10 text-info',
    accent: 'bg-accent-purple/10 text-accent-purple',
    delivered: 'bg-[#02B446] text-white shadow-sm',
    primary: 'bg-primary/10 text-primary',
    pending: `${STATUS_TONE_CLASSES.pending.bg} ${STATUS_TONE_CLASSES.pending.fg}`,
    approved: `${STATUS_TONE_CLASSES.approved.bg} ${STATUS_TONE_CLASSES.approved.fg}`,
    preparing: `${STATUS_TONE_CLASSES.preparing.bg} ${STATUS_TONE_CLASSES.preparing.fg}`,
    ok: `${STATUS_TONE_CLASSES.ok.bg} ${STATUS_TONE_CLASSES.ok.fg}`,
    alert: `${STATUS_TONE_CLASSES.alert.bg} ${STATUS_TONE_CLASSES.alert.fg}`,
    neutral: `${STATUS_TONE_CLASSES.neutral.bg} ${STATUS_TONE_CLASSES.neutral.fg}`,
    whatsapp: 'bg-status-whatsapp-bg text-status-whatsapp-fg',
    web: 'bg-status-web-bg text-status-web-fg',
};

const dotColors: Record<BadgeVariant, string> = {
    success: 'bg-success',
    warning: 'bg-warning',
    error: 'bg-error',
    info: 'bg-info',
    accent: 'bg-accent-purple',
    delivered: 'bg-white',
    primary: 'bg-primary',
    pending: STATUS_TONE_CLASSES.pending.dot,
    approved: STATUS_TONE_CLASSES.approved.dot,
    preparing: STATUS_TONE_CLASSES.preparing.dot,
    ok: STATUS_TONE_CLASSES.ok.dot,
    alert: STATUS_TONE_CLASSES.alert.dot,
    neutral: STATUS_TONE_CLASSES.neutral.dot,
    whatsapp: 'bg-status-whatsapp-fg',
    web: 'bg-status-web-fg',
};

export const Badge: React.FC<BadgeProps> = ({ variant, label, dot = false, className = '' }) => {
    return (
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide rounded-full ${variantStyles[variant]} ${className}`}>
            {dot && <span className={`w-1.5 h-1.5 rounded-full ${dotColors[variant]}`}></span>}
            <span translate="yes">{label}</span>
        </span>
    );
};
