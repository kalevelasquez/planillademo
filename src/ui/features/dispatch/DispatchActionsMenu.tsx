import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { Ban, Check, Eye, FileText, Truck, type LucideIcon } from 'lucide-react';
import { RowActionsMenu, type MenuItem } from '../../components/RowActionsMenu';
import type { DispatchAction } from './dispatchActions';

const ICONS: Record<DispatchAction['icon'], LucideIcon> = {
    check: Check, eye: Eye, truck: Truck, file: FileText, ban: Ban,
    x: Ban, message: Eye, edit: Eye, copy: Eye, trash: Ban, send: Eye, user: Eye,
};

interface DispatchActionsMenuProps {
    actions: DispatchAction[];
    onSelect: (id: DispatchAction['id']) => void;
    triggerLabel: string;
    presentation?: 'popover' | 'sheet';
    /** Dentro del SidePanel (z-[60]): el menu sube a z-[70]. */
    elevated?: boolean;
}

/** Menu "..." de despacho (tarjeta y panel): UNA sola fuente de reglas = `getDispatchActions`. */
export const DispatchActionsMenu: React.FC<DispatchActionsMenuProps> = ({ actions, onSelect, triggerLabel, presentation, elevated }) => {
    const { t } = useTranslation();
    const items: MenuItem[] = actions.map(a => {
        const Icon = ICONS[a.icon];
        return {
            id: a.id,
            label: t(a.labelKey as ParseKeys),
            icon: <Icon size={16} />,
            tone: a.tone,
            separatorBefore: a.separatorBefore,
        };
    });
    return (
        <RowActionsMenu
            items={items}
            triggerLabel={triggerLabel}
            presentation={presentation}
            elevated={elevated}
            onSelect={id => onSelect(id as DispatchAction['id'])}
        />
    );
};
