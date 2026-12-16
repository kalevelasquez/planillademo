import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MessageCircle } from 'lucide-react';
import type { Customer } from '../../../../services/customerService';
import { formatPhoneForDisplay } from '../../../../utils/phoneUtils';
import { Avatar } from '../../../components/Avatar';
import { Badge } from '../../../components/Badge';
import { GuestBadge } from '../components/GuestBadge';
import { LinkedBadge } from '../components/CustomerLinkControls';
import { customerCity, priceBadgeVariant } from './customerListRules';

/** Piezas presentacionales compartidas por la tabla (desktop) y las tarjetas (movil). */

/** Avatar + nombre (enlace al perfil) + contacto + badges de invitado / vinculado / inactivo. */
export const CustomerIdentity: React.FC<{ customer: Customer }> = ({ customer }) => {
    const { t } = useTranslation();
    return (
        <div className="flex min-w-0 items-center gap-3">
            <Avatar nombre={customer.business_name} size={36} />
            <div className="min-w-0">
                <Link to={`/clientes/${customer.id}`} className="block truncate font-bold text-heading hover:text-primary hover:underline" title={customer.business_name}>
                    {customer.business_name}
                </Link>
                {customer.contact_name && <div className="truncate text-caption text-text-secondary">{customer.contact_name}</div>}
                <div className="mt-1 flex flex-wrap items-center gap-1.5 empty:hidden">
                    <GuestBadge source={customer.source} />
                    <LinkedBadge linkedAt={customer.linked_at} />
                    {customer.status === 'inactivo' && <Badge variant="neutral" label={t('customers.list.row.inactive')} />}
                </div>
            </div>
        </div>
    );
};

/** Telefono con boton de WhatsApp siempre visible (oculto si no hay telefono). */
export const PhoneCell: React.FC<{ phone: string | null | undefined }> = ({ phone }) => {
    const { t } = useTranslation();
    if (!phone) return <span className="text-caption italic text-text-secondary/60">{t('common.phone_unavailable')}</span>;
    return (
        <div className="flex items-center gap-2">
            <a href={`tel:+${phone.replace(/-/g, '')}`} className="tabular-nums text-text-secondary transition-colors hover:text-primary">
                {formatPhoneForDisplay(phone)}
            </a>
            <button
                type="button"
                aria-label={t('customers.list.row.whatsapp')}
                title={t('customers.list.row.whatsapp')}
                onClick={async () => {
                    const { openWhatsApp } = await import('../../../../utils/whatsappUtils');
                    openWhatsApp(phone);
                }}
                className="shrink-0 cursor-pointer text-[#25D366] transition-transform hover:scale-110"
            >
                <MessageCircle size={16} fill="currentColor" />
            </button>
        </div>
    );
};

export const CityCell: React.FC<{ customer: Pick<Customer, 'municipality' | 'department'> }> = ({ customer }) => (
    <span className="text-body text-text-secondary">{customerCity(customer)}</span>
);

/** Chip de lista de precios; empleados llevan la nota de descuento en planilla (ACL-05). */
export const PriceCell: React.FC<{ customer: Pick<Customer, 'price_type'> }> = ({ customer }) => {
    const { t } = useTranslation();
    const price = customer.price_type || 'cliente';
    return (
        <div className="flex flex-col items-start gap-1">
            <Badge variant={priceBadgeVariant(price)} label={t(`customers.list.price.${price}`)} />
            {price === 'empleado' && <span className="text-[11px] text-text-secondary">{t('customers.list.row.employeeNote')}</span>}
        </div>
    );
};

/** Vendedor asignado o "Sin asignar" en color de alerta. */
export const SellerCell: React.FC<{ customer: Pick<Customer, 'assigned_seller_id' | 'seller'> }> = ({ customer }) => {
    const { t } = useTranslation();
    if (!customer.assigned_seller_id) {
        return <span className="text-body font-semibold text-status-alert-fg">{t('customers.list.row.noSeller')}</span>;
    }
    return <span className="text-body text-heading">{customer.seller?.full_name || t('customers.list.row.unknownSeller')}</span>;
};
