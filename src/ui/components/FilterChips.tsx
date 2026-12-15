import React from 'react';

export interface FilterChipOption {
    value: string;
    label: string;
    /** Conteo global; se muestra cuando esta definido (0 incluido). Un string (p. ej. un guion) se muestra tal cual. */
    count?: number | string;
}

export interface FilterChipsProps {
    options: FilterChipOption[];
    selected: string;
    onChange: (value: string) => void;
    ariaLabel?: string;
    className?: string;
}

/** Chips de filtro tipo toggle (botones nativos). Sin i18n. No notifica al re-pulsar el seleccionado. */
export const FilterChips: React.FC<FilterChipsProps> = ({ options, selected, onChange, ariaLabel, className = '' }) => (
    <div role="group" aria-label={ariaLabel} className={`flex flex-wrap items-center gap-2 ${className}`}>
        {options.map(option => {
            const isSelected = option.value === selected;
            return (
                <button
                    key={option.value}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => { if (!isSelected) onChange(option.value); }}
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                        isSelected
                            ? 'border-primary bg-primary text-white'
                            : 'border-border bg-surface-paper text-text-secondary hover:text-heading'
                    }`}
                >
                    <span>{option.label}</span>
                    {option.count !== undefined && (
                        <span className={`text-[11px] font-bold ${isSelected ? 'text-white/80' : 'text-text-tertiary'}`}>{option.count}</span>
                    )}
                </button>
            );
        })}
    </div>
);
