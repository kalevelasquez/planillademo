import { CONTACT } from '../../../../config/brand';
import { buildWhatsAppChatUrl } from '../../../../utils/whatsappOrderMessage';
import { useStoreWhatsapp } from './useStoreWhatsapp';

export interface StoreContact {
    /** Numero de WhatsApp configurado por el admin (`503XXXXXXXX`) o `null` (cargando / vacio). */
    whatsappNumber: string | null;
    /** `https://wa.me/...` o `null`: sin numero no hay item de WhatsApp (nunca un link muerto). */
    whatsappUrl: string | null;
    /** Telefono, email y direccion de `CONTACT`: solo cuando ya no son provisionales. */
    showCommercial: boolean;
    /** Hay al menos un item de contacto; si no, la seccion y sus enlaces de navegacion se ocultan. */
    hasContact: boolean;
}

/** Fuente unica de que contacto mostrar al visitante (seccion de la landing y enlace del footer). */
export function useStoreContact(): StoreContact {
    const whatsappNumber = useStoreWhatsapp();
    const placeholder: boolean = CONTACT.IS_PLACEHOLDER;
    const showCommercial = !placeholder;
    const whatsappUrl = whatsappNumber ? buildWhatsAppChatUrl(whatsappNumber) : null;
    return { whatsappNumber, whatsappUrl, showCommercial, hasContact: showCommercial || whatsappUrl !== null };
}
