import React from 'react';
import { useTranslation } from 'react-i18next';
import { MessageCircle } from 'lucide-react';

/** Badge "Invitado (WhatsApp)": solo para clientes con `source === 'whatsapp'` (E4.3, CGV-02). */
export const GuestBadge: React.FC<{ source?: string | null }> = ({ source }) => {
    const { t } = useTranslation();
    if (source !== 'whatsapp') return null;
    return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success/10 text-success text-[10px] font-bold uppercase tracking-wider w-fit">
            <MessageCircle size={10} />
            {t('customers.guestBadge')}
        </span>
    );
};
