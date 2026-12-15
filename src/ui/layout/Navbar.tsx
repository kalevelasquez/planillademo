import React from 'react';
import { useTranslation } from 'react-i18next';
import BrandLogo from '../../assets/images/logo-teknergy.png';
import { UserMenu } from './UserMenu';
import { NotificationBell } from './NotificationBell';

interface NavbarProps {
    title?: string;
    onNavigate?: (view: string) => void;
}

export const Navbar: React.FC<NavbarProps> = ({ title }) => {
    const { t } = useTranslation();
    const root = t('shell.breadcrumbRoot');

    return (
        <header className="print:hidden h-16 border-b border-border bg-surface-paper flex items-center justify-between px-6 sticky top-0 z-40 w-full">
            <div className="flex items-center gap-4 min-w-0">
                <img src={BrandLogo} alt="Logo Teknergy" className="md:hidden h-10 max-h-10 w-auto object-contain shrink-0" />
                <nav aria-label={root} className="hidden sm:flex items-center gap-sm min-w-0 text-body">
                    <span className="text-text-secondary">{root}</span>
                    {title && (
                        <>
                            <span aria-hidden="true" className="text-text-tertiary">/</span>
                            <span aria-current="page" className="font-display font-semibold text-heading truncate">{title}</span>
                        </>
                    )}
                </nav>
            </div>

            <div className="flex items-center gap-4">
                <NotificationBell />
                <UserMenu />
            </div>
        </header>
    );
};
