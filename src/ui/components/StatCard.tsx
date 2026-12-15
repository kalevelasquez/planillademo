import React from 'react';

export type StatCardTone = 'neutral' | 'alert';
export type StatCardHintTone = 'neutral' | 'negative' | 'positive';

export interface StatCardProps {
    label: string;
    /** Ya formateado por quien llama (separadores, moneda). */
    value: string | number;
    /** Linea secundaria opcional (unidad, contexto). */
    hint?: string;
    tone?: StatCardTone;
    /** Color solo de la linea `hint` (delta): neutral (default) | negative | positive. No toca el valor. */
    hintTone?: StatCardHintTone;
    className?: string;
}

// Clases LITERALES (Tailwind v4 solo genera strings completos).
const VALUE_TONE: Record<StatCardTone, string> = {
    neutral: 'text-heading',
    alert: 'text-status-alert-fg',
};

const HINT_TONE: Record<StatCardHintTone, string> = {
    neutral: 'text-text-secondary',
    negative: 'text-status-alert-fg',
    positive: 'text-success',
};

/** Tile de KPI. Sin i18n: todo el texto llega por props. */
export const StatCard: React.FC<StatCardProps> = ({ label, value, hint, tone = 'neutral', hintTone = 'neutral', className = '' }) => (
    <div
        role="group"
        aria-label={label}
        className={`flex flex-col gap-1 rounded-lg border border-border bg-surface-paper p-4 ${className}`}
    >
        <span className="text-[11px] font-semibold uppercase tracking-widest text-text-tertiary">{label}</span>
        <span className={`font-display text-2xl font-bold leading-tight ${VALUE_TONE[tone]}`}>{value}</span>
        {hint && <span data-testid="stat-hint" className={`text-xs ${HINT_TONE[hintTone]}`}>{hint}</span>}
    </div>
);
