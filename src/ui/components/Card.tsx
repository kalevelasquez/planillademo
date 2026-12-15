import React, { type ReactNode } from 'react';

interface CardProps {
    children: ReactNode;
    className?: string;
    onClick?: () => void;
}

export const Card: React.FC<CardProps> = ({ children, className = '', onClick }) => {
    const baseStyles = 'bg-surface-paper rounded-lg shadow-[0_1px_2px_rgba(14,42,32,0.04)] border border-border overflow-hidden';

    return (
        <div
            className={`${baseStyles} ${className} ${onClick ? 'cursor-pointer hover:shadow-md transition-shadow' : ''}`}
            onClick={onClick}
        >
            {children}
        </div>
    );
};
