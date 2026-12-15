import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export interface SidePanelProps {
    isOpen: boolean;
    onClose: () => void;
    /** Titulo visible; ademas etiqueta el dialogo (aria-labelledby). */
    title: React.ReactNode;
    /** Texto accesible del boton de cierre (la primitiva no conoce i18n). */
    closeLabel: string;
    children: React.ReactNode;
    footer?: React.ReactNode;
    /**
     * Id de un nodo DENTRO de `title` que etiqueta el dialogo (p. ej. el h2 del cliente). Sin el, se etiqueta
     * con todo el bloque `title`, que puede ser un parrafo largo para lectores de pantalla.
     */
    titleId?: string;
}

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Panel lateral modal (R3a). Portal a `document.body` (hereda los tokens de `html.theme-panel`),
 * `role="dialog"`, foco inicial en cerrar, trampa de Tab, restaura el foco al abridor y bloquea el
 * scroll del body. Esc se atiende en el contenedor y se IGNORA si un hijo (p. ej. un menu "...")
 * ya lo manejo (`defaultPrevented`). Clases LITERALES: nunca `max-w-md` (--spacing-md lo colapsa).
 * Capas: panel z-[60]; menu elevado z-[70]; PDF z-[100]; ConfirmModal/Toast mas arriba.
 */
export const SidePanel: React.FC<SidePanelProps> = ({
    isOpen, onClose, title, closeLabel, children, footer, titleId: labelNodeId,
}) => {
    const blockId = useId();
    const labelledBy = labelNodeId ?? blockId;
    const panelRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);

    // Foco inicial + restauracion del foco al abridor.
    useEffect(() => {
        if (!isOpen) return;
        const opener = document.activeElement as HTMLElement | null;
        closeRef.current?.focus();
        return () => { opener?.focus?.(); };
    }, [isOpen]);

    // Bloqueo de scroll del body mientras esta abierto.
    useEffect(() => {
        if (!isOpen) return;
        const previous = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = previous; };
    }, [isOpen]);

    if (!isOpen) return null;

    const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Escape') {
            if (!e.defaultPrevented) onClose();
            return;
        }
        if (e.key !== 'Tab') return;
        const nodes = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        // El contenedor (tabIndex -1) recibe el foco al hacer clic en texto: Shift+Tab desde el debe dar la vuelta.
        if (e.shiftKey && (active === first || active === panelRef.current)) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && active === last) {
            e.preventDefault();
            first.focus();
        }
    };

    return createPortal(
        <>
            <div
                data-testid="side-panel-overlay"
                className="fixed inset-0 z-[55] bg-black/40"
                onClick={onClose}
            />
            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={labelledBy}
                tabIndex={-1}
                onKeyDown={onKeyDown}
                className="fixed inset-y-0 right-0 w-full md:w-[36rem] z-[60] flex flex-col focus:outline-none border-l border-border bg-surface-paper shadow-xl animate-in slide-in-from-right duration-200"
            >
                <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
                    <div id={labelNodeId ? undefined : blockId} className="min-w-0 flex-1 text-heading">{title}</div>
                    <button
                        ref={closeRef}
                        type="button"
                        aria-label={closeLabel}
                        onClick={onClose}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-heading focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                    >
                        <X size={18} />
                    </button>
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
                {footer && <footer className="shrink-0 border-t border-border bg-surface-paper px-5 py-3">{footer}</footer>}
            </div>
        </>,
        document.body
    );
};
