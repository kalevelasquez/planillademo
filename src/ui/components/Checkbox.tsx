import React, { useEffect, useRef } from 'react';

export interface CheckboxProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    indeterminate?: boolean;
    disabled?: boolean;
    label?: string;
    'aria-label'?: string;
    className?: string;
}

const BOX =
    'h-4 w-4 shrink-0 cursor-pointer rounded border border-border accent-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50';

export const Checkbox: React.FC<CheckboxProps> = ({
    checked,
    onChange,
    indeterminate = false,
    disabled = false,
    label,
    'aria-label': ariaLabel,
    className = '',
}) => {
    const ref = useRef<HTMLInputElement>(null);

    // `indeterminate` solo existe como propiedad del DOM (no atributo): se sincroniza sin setState.
    useEffect(() => {
        if (ref.current) ref.current.indeterminate = indeterminate;
    }, [indeterminate]);

    const input = (
        <input
            ref={ref}
            type="checkbox"
            checked={checked}
            disabled={disabled}
            aria-label={label ? undefined : ariaLabel}
            aria-checked={indeterminate ? 'mixed' : checked}
            onChange={e => { if (!disabled) onChange(e.target.checked); }}
            className={`${BOX} ${label ? '' : className}`}
        />
    );

    if (!label) return input;
    return (
        <label className={`inline-flex items-center gap-2 text-sm text-heading ${className}`}>
            {input}
            <span>{label}</span>
        </label>
    );
};
