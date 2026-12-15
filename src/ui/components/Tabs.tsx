import React, { useRef } from 'react';
import { formatBadgeCount } from '../layout/navSections';

export interface TabItem {
    key: string;
    label: string;
    /** Conteo global del tab; se oculta cuando es 0/undefined (formatBadgeCount). */
    count?: number;
}

export interface TabsProps {
    items: TabItem[];
    value: string;
    onChange: (key: string) => void;
    ariaLabel?: string;
    className?: string;
}

export const Tabs: React.FC<TabsProps> = ({ items, value, onChange, ariaLabel, className = '' }) => {
    const refs = useRef<(HTMLButtonElement | null)[]>([]);

    const go = (index: number) => {
        const target = items[index];
        if (!target) return;
        onChange(target.key);
        refs.current[index]?.focus();
    };

    const onKeyDown = (e: React.KeyboardEvent, index: number) => {
        const last = items.length - 1;
        switch (e.key) {
            case 'ArrowRight': e.preventDefault(); go(index === last ? 0 : index + 1); break;
            case 'ArrowLeft': e.preventDefault(); go(index === 0 ? last : index - 1); break;
            case 'Home': e.preventDefault(); go(0); break;
            case 'End': e.preventDefault(); go(last); break;
        }
    };

    return (
        <div
            role="tablist"
            aria-label={ariaLabel}
            className={`flex items-center gap-1 overflow-x-auto border-b border-border ${className}`}
        >
            {items.map((item, index) => {
                const selected = item.key === value;
                const count = formatBadgeCount(item.count);
                return (
                    <button
                        key={item.key}
                        ref={el => { refs.current[index] = el; }}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => onChange(item.key)}
                        onKeyDown={e => onKeyDown(e, index)}
                        className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                            selected
                                ? 'border-primary text-heading'
                                : 'border-transparent text-text-secondary hover:text-heading'
                        }`}
                    >
                        <span>{item.label}</span>
                        {count && (
                            <span
                                className={`inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${
                                    selected ? 'bg-primary text-white' : 'bg-surface text-text-secondary'
                                }`}
                            >
                                {count}
                            </span>
                        )}
                    </button>
                );
            })}
        </div>
    );
};
