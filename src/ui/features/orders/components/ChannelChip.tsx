import React from 'react';
import { MessageCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isWhatsAppOrder } from '../webOrderRules';

/** Chip "WhatsApp": solo se renderiza si el pedido entro por el canal WhatsApp de la tienda (E4.2). */
export const ChannelChip: React.FC<{ channel?: string | null }> = ({ channel }) => {
    const { t } = useTranslation();
    if (!isWhatsAppOrder({ channel })) return null;
    return (
        <span
            data-testid="channel-chip-whatsapp"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success/10 text-success text-[10px] font-bold uppercase tracking-wider w-fit"
        >
            <MessageCircle size={10} />
            {t('orders.web.channelWhatsapp')}
        </span>
    );
};
