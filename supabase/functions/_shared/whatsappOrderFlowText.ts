/**
 * supabase/functions/_shared/whatsappOrderFlowText.ts
 * TODA la copia del bot de pedidos (2b) en un solo modulo, espanol rioplatense (voseo), para revisarla
 * en un solo lugar. Los textos citados en los specs (whatsapp-chat-ordering) son normativos:
 *  - "¡Recibimos tu pedido N.º X! ✅ Lo vamos a revisar…"
 *  - "No encontramos el pedido… contanos qué necesitás"
 *  - "el pedido no quedó registrado, te ayudamos a armarlo"
 * Los precios SIEMPRE se muestran como aproximados ("aprox."); el total lo decide el personal al aprobar.
 */
import type { CartItem, ProductOption } from './whatsappOrderFlow.ts';
import { formatQuantity, unitLabel } from './whatsappUnits.ts';

/** Limite de un mensaje de texto de WhatsApp es 4096 caracteres; dejamos margen. */
export const MAX_WHATSAPP_TEXT = 4000;

export function formatMoney(value: number): string {
    return `$${(Number.isFinite(value) ? value : 0).toFixed(2)}`;
}

export function optionLabel(p: { name: string; caliber: string | null; quality: string | null }): string {
    return [p.name, p.caliber, p.quality].filter((x): x is string => typeof x === 'string' && x.trim() !== '').join(' ');
}

export function formatOptions(options: ProductOption[]): string {
    const lines = options.map(
        (o, i) => `${i + 1}. ${optionLabel(o)} — aprox. ${formatMoney(o.price)} por ${unitLabel(o.sale_unit, 1)}`,
    );
    return `Esto es lo que encontré:\n${lines.join('\n')}\n\nRespondé con el número de la opción que querés.`;
}

function lineTotal(i: CartItem): number {
    return i.price * i.quantity;
}

export function formatItemLines(items: CartItem[]): string {
    return items.map((i) => `• ${formatQuantity(i.quantity, i.sale_unit)} de ${optionLabel(i)} — aprox. ${formatMoney(lineTotal(i))}`).join('\n');
}

export function formatTotal(items: CartItem[]): string {
    return `Total aproximado: ${formatMoney(items.reduce((sum, i) => sum + lineTotal(i), 0))}`;
}

export function formatSummary(items: CartItem[]): string {
    return (
        `Este es tu pedido:\n${formatItemLines(items)}\n\n${formatTotal(items)}\n` +
        'Los precios son aproximados; el total final lo confirma el equipo al revisar tu pedido.\n\n' +
        'Escribí CONFIRMAR para seguir, REINICIAR para empezar de nuevo o SALIR para descartar el pedido.'
    );
}

export function formatFinalSummary(items: CartItem[], name: string, address: string): string {
    return (
        `Revisá tu pedido:\n${formatItemLines(items)}\n\n${formatTotal(items)}\n\n` +
        `Nombre: ${name}\nDirección de entrega: ${address}\n\n` +
        'Escribí CONFIRMAR para enviar el pedido, REINICIAR para empezar de nuevo o SALIR para descartarlo.'
    );
}

export const TEXT = {
    greetingNew: '¡Hola! 👋 Soy el asistente de pedidos. ¿Qué producto querés pedir? Escribime el nombre, por ejemplo: aguacate.',
    greetingKnown: (name: string) => `¡Hola, ${name}! 👋 ¿Qué producto querés pedir hoy? Escribime el nombre, por ejemplo: aguacate.`,
    searchPrompt: '¿Qué producto querés agregar? Escribime el nombre.',
    noMatch: 'No encontré ese producto. Probá con otra palabra o con el nombre más corto.',
    invalidOption: 'Esa opción no es válida.',
    askQty: (o: ProductOption) => `¿Cuántas ${unitLabel(o.sale_unit, 2)} de ${optionLabel(o)} querés? (hay ${formatQuantity(o.available, o.sale_unit)} disponibles). Escribí solo el número.`,
    qtyInvalid: (o: ProductOption) => `No entendí la cantidad. Escribí un número entero entre 1 y 500 de ${unitLabel(o.sale_unit, 2)}.`,
    shortage: (o: ProductOption, available: number) =>
        `Solo hay ${formatQuantity(available, o.sale_unit)} de ${optionLabel(o)}. Podés pedir esa cantidad o elegir otra opción similar:`,
    added: (i: CartItem) => `Listo, agregué ${formatQuantity(i.quantity, i.sale_unit)} de ${optionLabel(i)}.`,
    askMore: '¿Algo más? Respondé SI para agregar otro producto o NO para ver el resumen.',
    cartFull: (max: number) => `Llegaste al máximo de ${max} productos por pedido, así que pasamos al resumen.`,
    summaryHint: 'Escribí CONFIRMAR para seguir, REINICIAR para empezar de nuevo o SALIR para descartar el pedido.',
    askName: '¿A nombre de quién va el pedido? Escribime tu nombre completo.',
    nameInvalid: 'No entendí el nombre. Escribime tu nombre completo (entre 2 y 120 letras).',
    askAddress: '¿Cuál es la dirección de entrega? Escribila con el mayor detalle posible.',
    addressInvalid: 'La dirección es muy corta o muy larga. Escribila con detalle (entre 5 y 300 caracteres).',
    confirmAddress: (address: string) =>
        `¿Entregamos en tu dirección guardada?\n${address}\n\nRespondé 1 para usarla o 2 para indicar otra dirección.`,
    confirmAddressInvalid: 'Respondé 1 para usar tu dirección guardada o 2 para indicar otra.',
    orderReceived: (number: string) =>
        `¡Recibimos tu pedido N.º ${number}! ✅ Lo vamos a revisar y te avisamos por aquí cuando avance.`,
    storeOrderReceived: (number: string) =>
        `¡Recibimos tu pedido N.º ${number}! ✅ Lo vamos a revisar y te avisamos por aquí cuando avance.`,
    storeNotFound: 'No encontramos el pedido que mencionás. Si querés, contanos qué necesitás y te ayudamos a armarlo.',
    storeNoNumber: 'El pedido no quedó registrado, pero te ayudamos a armarlo por aquí.',
    outOfStock: (name: string | undefined) => `No alcanza ${name ?? 'alguno de los productos'} para completar tu pedido. Revisá el resumen y ajustalo.`,
    apology: 'Lo sentimos, no pudimos registrar tu pedido en este momento. Probá de nuevo más tarde o escribinos para ayudarte.',
    addressRejected: 'No pudimos usar esa dirección. Escribila de nuevo con detalle (entre 5 y 300 caracteres).',
    noPhone: 'Para tomar tu pedido necesitamos tu número de teléfono en WhatsApp, y no lo tenemos disponible. Escribinos desde un contacto con número visible o hacé tu pedido en la tienda.',
    generalError: 'Tuvimos un problema para procesar tu mensaje. Probá de nuevo en un momento.',
    exited: 'Listo, descartamos el pedido. Cuando quieras empezar otro, escribinos.',
    restarted: 'Empecemos de nuevo.',
    askUpdates:
        '¿Querés recibir avisos sobre el estado de tu pedido (aprobado, en preparación, entregado) por WhatsApp? Respondé SI o NO. Podés darte de baja cuando quieras escribiendo BAJA.',
    askReminders: '¿Querés que te enviemos recordatorios de compra por WhatsApp? Respondé SI o NO. Podés darte de baja cuando quieras escribiendo BAJA.',
    updatesYes: '¡Gracias! Te vamos a avisar de cada cambio de tu pedido.',
    updatesNo: 'Entendido, solo te avisaremos cuando tu pedido esté en preparación o si se cancela.',
    remindersYes: '¡Gracias! Te enviaremos recordatorios de compra. Escribí BAJA cuando quieras dejar de recibirlos.',
    remindersNo: 'Entendido, no te enviaremos recordatorios.',
    consentSkipped: 'Listo, no te preguntamos más por ahora. ¡Gracias por tu pedido!',
    consentRetry: 'No entendí tu respuesta. Respondé SI o NO, por favor.',
} as const;
