import React from 'react';
import { useTranslation } from 'react-i18next';
import { MapPin, Phone, User, UserCheck } from 'lucide-react';
import type { Customer } from '../../../../services/customerService';
import { formatPhoneForDisplay } from '../../../../utils/phoneUtils';
import { Avatar } from '../../../components/Avatar';
import { GuestBadge } from '../components/GuestBadge';
import { LinkedBadge } from '../components/CustomerLinkControls';
import { addressLines, formatMonthYear, weekdayName } from './profileFormat';

interface ProfileHeaderProps {
    customer: Customer;
    /** Cadencia de compra (de los KPIs); null/ausente => el subtitulo no la menciona. */
    cadence?: { days: number; weekday: number | null } | null;
    /** Slot del menu de acciones / boton principal. */
    actions?: React.ReactNode;
}

export const ProfileHeader: React.FC<ProfileHeaderProps> = ({ customer, cadence = null, actions }) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;
    const address = addressLines(customer);
    const isActive = customer.status === 'activo';

    const handleWhatsApp = async () => {
        if (!customer.phone) return;
        const { openWhatsApp } = await import('../../../../utils/whatsappUtils');
        openWhatsApp(customer.phone);
    };

    return (
        <div className="bg-white border border-border rounded-xl p-md md:p-lg flex flex-col gap-md lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-md min-w-0">
                <Avatar nombre={customer.business_name} size={64} className="shrink-0" />
                <div className="flex flex-col gap-xs min-w-0">
                    <div className="flex flex-wrap items-center gap-sm">
                        <h1 className="text-h2 font-display text-heading break-words">{customer.business_name}</h1>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${isActive ? 'bg-success/10 text-success' : 'bg-surface text-text-secondary border border-border'}`}>
                            {t(`customerProfile.status.${customer.status}`)}
                        </span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-bold uppercase tracking-wider">
                            {t(`customerProfile.price.${customer.price_type}`)}
                        </span>
                        <GuestBadge source={customer.source} />
                        <LinkedBadge linkedAt={customer.linked_at} />
                    </div>
                    <p className="text-caption text-text-secondary">
                        <span>{t('customerProfile.header.since', { date: formatMonthYear(customer.created_at, lang) })}</span>
                        {cadence && (
                            <span>
                                {' · '}
                                {cadence.days === 7
                                    ? t('customerProfile.cadence.everyWeek')
                                    : t('customerProfile.cadence.everyDays', { count: cadence.days })}
                                {cadence.weekday !== null && (
                                    <span>{', '}{t('customerProfile.cadence.onWeekday', { weekday: weekdayName(cadence.weekday, lang) })}</span>
                                )}
                            </span>
                        )}
                    </p>

                    <div className="flex flex-col gap-xs mt-xs text-body text-text-primary">
                        {customer.contact_name && (
                            <span className="inline-flex items-center gap-xs"><User size={14} className="text-text-secondary" />{customer.contact_name}</span>
                        )}
                        {customer.phone && (
                            <span className="inline-flex items-center gap-xs">
                                <Phone size={14} className="text-text-secondary" />
                                {formatPhoneForDisplay(customer.phone)}
                                <button
                                    type="button"
                                    onClick={handleWhatsApp}
                                    aria-label={t('customerProfile.header.whatsapp')}
                                    title={t('customerProfile.header.whatsapp')}
                                    className="ml-xs text-success hover:underline text-caption font-semibold"
                                >
                                    WhatsApp
                                </button>
                            </span>
                        )}
                        <span className="inline-flex items-start gap-xs">
                            <MapPin size={14} className="text-text-secondary mt-0.5 shrink-0" />
                            {address.primary ? (
                                <span className="flex flex-col">
                                    <span>{address.primary}</span>
                                    {address.secondary && <span className="text-caption text-text-secondary">{address.secondary}</span>}
                                </span>
                            ) : (
                                <span className="text-text-secondary">{t('customerProfile.header.noAddress')}</span>
                            )}
                        </span>
                        <span className="inline-flex items-center gap-xs">
                            <UserCheck size={14} className="text-text-secondary" />
                            {customer.seller?.full_name ? (
                                <span>{customer.seller.full_name}</span>
                            ) : (
                                <span className="text-error font-semibold">{t('customerProfile.header.unassigned')}</span>
                            )}
                        </span>
                    </div>
                </div>
            </div>
            {actions && <div className="flex items-center gap-sm shrink-0">{actions}</div>}
        </div>
    );
};
