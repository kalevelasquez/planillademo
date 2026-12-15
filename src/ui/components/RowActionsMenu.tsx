import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';

export interface MenuItem {
    id: string;
    label: string;
    icon?: React.ReactNode;
    tone?: 'default' | 'primary' | 'destructive';
    disabled?: boolean;
    /** Se muestra como title + descripcion accesible cuando el item esta deshabilitado. */
    disabledReason?: string;
    /** Divisor antes del item (acciones destructivas al final). */
    separatorBefore?: boolean;
}

export interface RowActionsMenuProps {
    items: MenuItem[];
    onSelect: (id: string) => void;
    triggerLabel: string;
    /** 'popover' (tabla) o 'sheet' (bottom sheet en tarjetas moviles). */
    presentation?: 'popover' | 'sheet';
    className?: string;
    /** Dentro de un SidePanel (z-[60]): menu z-[70] y backdrop z-[65] para quedar por encima. */
    elevated?: boolean;
    /** Contenido del disparador (etiqueta + icono) en lugar del icono `MoreHorizontal`. El nombre accesible sigue siendo `triggerLabel`. */
    triggerContent?: React.ReactNode;
}

const MENU_WIDTH_PX = 224; // w-[14rem]
const ITEM_HEIGHT_PX = 40;
const VIEWPORT_MARGIN_PX = 8;

interface Position {
    placement: 'bottom' | 'top';
    left: number;
    top?: number;
    bottom?: number;
}

// Clases LITERALES (Tailwind v4). El disparador con contenido no fija 8x8 para que no choque con `className`.
const TRIGGER_ICON_CLASS = 'inline-flex h-8 w-8 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-heading focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30';
const TRIGGER_CONTENT_CLASS = 'inline-flex h-10 items-center justify-center gap-2 rounded-md border border-border bg-surface-paper px-3 text-sm font-semibold text-heading transition-colors hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30';

const TONE_CLASS: Record<NonNullable<MenuItem['tone']>, string> = {
    default: 'text-heading',
    primary: 'text-primary font-semibold',
    destructive: 'text-error',
};

export const RowActionsMenu: React.FC<RowActionsMenuProps> = ({
    items,
    onSelect,
    triggerLabel,
    presentation = 'popover',
    className = '',
    elevated = false,
    triggerContent,
}) => {
    const [position, setPosition] = useState<Position | null>(null);
    const [open, setOpen] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const baseId = useId();
    const isSheet = presentation === 'sheet';

    const close = useCallback((restoreFocus = false) => {
        setOpen(false);
        if (restoreFocus) triggerRef.current?.focus();
    }, []);

    const toggle = () => {
        if (open) return close();
        const rect = triggerRef.current?.getBoundingClientRect();
        if (rect && !isSheet) {
            const estimated = items.length * ITEM_HEIGHT_PX + 16;
            const flip = rect.bottom + estimated + VIEWPORT_MARGIN_PX > window.innerHeight && rect.top > estimated;
            const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(rect.right - MENU_WIDTH_PX, window.innerWidth - MENU_WIDTH_PX - VIEWPORT_MARGIN_PX));
            setPosition(flip
                ? { placement: 'top', left, bottom: window.innerHeight - rect.top + 4 }
                : { placement: 'bottom', left, top: rect.bottom + 4 });
        }
        setOpen(true);
    };

    const enabledItems = () =>
        Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []);

    // Foco inicial al abrir + cierre por Escape / click fuera / scroll / resize.
    useEffect(() => {
        if (!open) return;
        enabledItems()[0]?.focus();

        // preventDefault: un SidePanel contenedor ignora Esc ya manejado (cierra solo el menu).
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(true); } };
        const onDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
            close();
        };
        const onViewport = () => close();
        document.addEventListener('keydown', onKey);
        document.addEventListener('mousedown', onDown);
        if (!isSheet) {
            window.addEventListener('scroll', onViewport, true);
            window.addEventListener('resize', onViewport);
        }
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('mousedown', onDown);
            window.removeEventListener('scroll', onViewport, true);
            window.removeEventListener('resize', onViewport);
        };
    }, [open, isSheet, close]);

    const select = (item: MenuItem) => {
        if (item.disabled) return;
        close();
        onSelect(item.id);
    };

    const onMenuKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
            // Burbujea por el arbol de React hasta el SidePanel (aunque el menu este en un portal).
            e.preventDefault();
            close(true);
            return;
        }
        const list = enabledItems();
        if (list.length === 0) return;
        const index = list.findIndex(el => el === document.activeElement);
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            list[index === -1 || index === list.length - 1 ? 0 : index + 1].focus();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            list[index <= 0 ? list.length - 1 : index - 1].focus();
        } else if (e.key === 'Enter' && index !== -1) {
            e.preventDefault();
            const item = items.find(i => `${baseId}-${i.id}` === list[index].id);
            if (item) select(item);
        }
    };

    // Clases LITERALES (Tailwind v4): la variante elevada no se compone por interpolacion.
    const menuClass = isSheet
        ? `fixed inset-x-0 bottom-0 ${elevated ? 'z-[70]' : 'z-50'} rounded-t-xl border border-border bg-surface-paper p-2 pb-6 shadow-xl`
        : `fixed ${elevated ? 'z-[70]' : 'z-50'} w-[14rem] rounded-lg border border-border bg-surface-paper py-1 shadow-lg`;
    const menuStyle: React.CSSProperties | undefined = !isSheet && position
        ? { left: position.left, top: position.top, bottom: position.bottom }
        : undefined;

    const menu = (
        <>
            {isSheet && (
                <div
                    data-testid="row-actions-backdrop"
                    className={`fixed inset-0 ${elevated ? 'z-[65]' : 'z-40'} bg-black/40`}
                    onClick={() => close()}
                />
            )}
            <div
                ref={menuRef}
                role="menu"
                aria-label={triggerLabel}
                data-presentation={presentation}
                data-placement={isSheet ? 'bottom' : position?.placement}
                className={menuClass}
                style={menuStyle}
                onKeyDown={onMenuKeyDown}
            >
                {items.map(item => {
                    const itemId = `${baseId}-${item.id}`;
                    const reasonId = `${itemId}-reason`;
                    const tone = item.disabled ? 'text-text-secondary' : TONE_CLASS[item.tone ?? 'default'];
                    return (
                        <React.Fragment key={item.id}>
                            {item.separatorBefore && <div role="separator" className="my-1 h-px bg-border" />}
                            <button
                                id={itemId}
                                type="button"
                                role="menuitem"
                                tabIndex={-1}
                                aria-disabled={item.disabled || undefined}
                                aria-describedby={item.disabled && item.disabledReason ? reasonId : undefined}
                                title={item.disabled ? item.disabledReason : undefined}
                                onClick={() => select(item)}
                                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm focus:outline-none ${tone} ${
                                    item.disabled ? 'cursor-not-allowed opacity-60' : 'hover:bg-surface focus:bg-surface'
                                }`}
                            >
                                {item.icon && <span className="shrink-0" aria-hidden="true">{item.icon}</span>}
                                <span>{item.label}</span>
                            </button>
                            {item.disabled && item.disabledReason && (
                                <span id={reasonId} className="sr-only">{item.disabledReason}</span>
                            )}
                        </React.Fragment>
                    );
                })}
            </div>
        </>
    );

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                aria-label={triggerLabel}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={toggle}
                className={`${triggerContent ? TRIGGER_CONTENT_CLASS : TRIGGER_ICON_CLASS} ${className}`}
            >
                {triggerContent ?? <MoreHorizontal size={18} />}
            </button>
            {open && createPortal(menu, document.body)}
        </>
    );
};
