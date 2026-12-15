import React from 'react';
import type { ElementType, ReactNode } from 'react';
import { IconBox, type IconBoxVariant } from './IconBox';

export interface PageHeaderProps {
    /** Opcional desde el rediseno R1: sin icono no se renderiza la caja. */
    icon?: ElementType;
    title: string;
    description?: string;
    /** Sobretitulo en mayusculas (ej. la seccion: OPERACION). */
    eyebrow?: string;
    /** Acciones a la derecha (boton secundario + primario). */
    actions?: ReactNode;
    className?: string;
    variant?: IconBoxVariant;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
    icon: Icon,
    title,
    description,
    eyebrow,
    actions,
    className = '',
    variant = 'primary'
}) => {
    return (
        <div className={`flex items-center gap-5 border-b border-border pb-8 mb-2 ${className}`}>
            {Icon && <IconBox icon={Icon} size="lg" variant={variant} className="shadow-sm border border-white/10" />}

            <div className="flex flex-col gap-0.5 min-w-0">
                {eyebrow && (
                    <span className="text-[11px] font-semibold uppercase tracking-widest text-text-tertiary">
                        {eyebrow}
                    </span>
                )}
                <h1 className="text-2xl md:text-3xl font-display font-bold text-heading tracking-tight leading-tight">
                    {title}
                </h1>
                {description && (
                    <p className="text-sm md:text-base text-text-secondary leading-normal max-w-2xl">
                        {description}
                    </p>
                )}
            </div>

            {actions && <div className="ml-auto flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
    );
};
