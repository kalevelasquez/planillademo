import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { RowActionsMenu, type MenuItem } from './RowActionsMenu';
import { SidePanel } from './SidePanel';

const items = (over: Partial<MenuItem>[] = []): MenuItem[] => [
    { id: 'approve', label: 'Aprobar', tone: 'primary' },
    { id: 'view', label: 'Ver detalle' },
    { id: 'reject', label: 'Rechazar', tone: 'destructive', separatorBefore: true },
    ...over.map((o, i) => ({ id: `extra${i}`, label: `Extra ${i}`, ...o })),
];

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Acciones' }));

describe('RowActionsMenu', () => {
    describe('triggerContent', () => {
        it('renders custom content instead of the MoreHorizontal icon and keeps the accessible name', () => {
            render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Importar o exportar" triggerContent={<span>Importar o exportar</span>} />);
            const trigger = screen.getByRole('button', { name: 'Importar o exportar' });
            expect(trigger).toHaveTextContent('Importar o exportar');
            expect(trigger.querySelector('svg')).toBeNull();
            expect(trigger.className).not.toContain('w-8');
        });

        it('still opens the menu and selects items', () => {
            const onSelect = vi.fn();
            render(<RowActionsMenu items={items()} onSelect={onSelect} triggerLabel="Acciones" triggerContent={<span>Menu</span>} />);
            open();
            fireEvent.click(screen.getByRole('menuitem', { name: 'Ver detalle' }));
            expect(onSelect).toHaveBeenCalledWith('view');
        });

        it('keeps the icon-only 8x8 trigger when triggerContent is not given', () => {
            render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" />);
            const trigger = screen.getByRole('button', { name: 'Acciones' });
            expect(trigger.querySelector('svg')).not.toBeNull();
            expect(trigger.className).toContain('w-8');
        });
    });

    it('is closed by default and opens a menu portaled to document.body', () => {
        const { container } = render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" />);
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        open();
        const menu = screen.getByRole('menu');
        expect(container.contains(menu)).toBe(false);
        expect(document.body.contains(menu)).toBe(true);
        expect(screen.getByRole('button', { name: 'Acciones' })).toHaveAttribute('aria-expanded', 'true');
        expect(within(menu).getAllByRole('menuitem')).toHaveLength(3);
    });

    it('uses a fixed 14rem width popover by default', () => {
        render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" />);
        open();
        expect(screen.getByRole('menu').className).toContain('w-[14rem]');
    });

    it('renders a divider before separatorBefore items', () => {
        render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" />);
        open();
        const seps = screen.getAllByRole('separator');
        expect(seps).toHaveLength(1);
        const menuitems = screen.getAllByRole('menuitem');
        expect(seps[0].nextElementSibling).toBe(menuitems[2]);
    });

    it('selects an item, calls onSelect and closes', () => {
        const onSelect = vi.fn();
        render(<RowActionsMenu items={items()} onSelect={onSelect} triggerLabel="Acciones" />);
        open();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Ver detalle' }));
        expect(onSelect).toHaveBeenCalledWith('view');
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('disabled item shows its reason, does not fire and keeps the menu open', () => {
        const onSelect = vi.fn();
        render(
            <RowActionsMenu
                items={items([{ id: 'legacy', label: 'Aprobar legacy', disabled: true, disabledReason: 'Pedido interno' }])}
                onSelect={onSelect}
                triggerLabel="Acciones"
            />
        );
        open();
        const item = screen.getByRole('menuitem', { name: /Aprobar legacy/ });
        expect(item).toHaveAttribute('aria-disabled', 'true');
        expect(item).toHaveAttribute('title', 'Pedido interno');
        const describedBy = item.getAttribute('aria-describedby');
        expect(describedBy).toBeTruthy();
        expect(document.getElementById(describedBy!)).toHaveTextContent('Pedido interno');
        fireEvent.click(item);
        expect(onSelect).not.toHaveBeenCalled();
        expect(screen.getByRole('menu')).toBeInTheDocument();
    });

    it('closes on Escape, restoring focus to the trigger', () => {
        render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" />);
        open();
        fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Acciones' })).toHaveFocus();
    });

    it('closes on outside mousedown', () => {
        render(<div><span data-testid="out">fuera</span><RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" /></div>);
        open();
        fireEvent.mouseDown(screen.getByTestId('out'));
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('navigates with ArrowDown/ArrowUp (skipping disabled) and activates with Enter', () => {
        const onSelect = vi.fn();
        render(
            <RowActionsMenu
                items={[
                    { id: 'a', label: 'A' },
                    { id: 'b', label: 'B', disabled: true, disabledReason: 'no' },
                    { id: 'c', label: 'C' },
                ]}
                onSelect={onSelect}
                triggerLabel="Acciones"
            />
        );
        open();
        const menu = screen.getByRole('menu');
        const [a, , c] = screen.getAllByRole('menuitem');
        expect(a).toHaveFocus();
        fireEvent.keyDown(menu, { key: 'ArrowDown' });
        expect(c).toHaveFocus();
        fireEvent.keyDown(menu, { key: 'ArrowDown' });
        expect(a).toHaveFocus();
        fireEvent.keyDown(menu, { key: 'ArrowUp' });
        expect(c).toHaveFocus();
        fireEvent.keyDown(menu, { key: 'Enter' });
        expect(onSelect).toHaveBeenCalledWith('c');
    });

    it('flips up when there is no room below the trigger', () => {
        render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" />);
        const trigger = screen.getByRole('button', { name: 'Acciones' });
        trigger.getBoundingClientRect = () => ({ top: 740, bottom: 770, left: 900, right: 930, width: 30, height: 30, x: 900, y: 740, toJSON: () => ({}) });
        Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
        open();
        expect(screen.getByRole('menu').getAttribute('data-placement')).toBe('top');
    });

    it('sheet presentation renders a bottom sheet with a backdrop', () => {
        render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" presentation="sheet" />);
        open();
        const menu = screen.getByRole('menu');
        expect(menu.className).toContain('fixed');
        expect(menu.className).toContain('bottom-0');
        expect(menu.getAttribute('data-presentation')).toBe('sheet');
        fireEvent.click(screen.getByTestId('row-actions-backdrop'));
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
    describe('elevated (inside SidePanel)', () => {
        it('uses z-[70] for the popover and z-[65] for the sheet backdrop when elevated', () => {
            render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" elevated />);
            open();
            expect(screen.getByRole('menu').className).toContain('z-[70]');
            expect(screen.getByRole('menu').className).not.toContain('z-50');
        });

        it('elevated sheet puts the backdrop at z-[65]', () => {
            render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" presentation="sheet" elevated />);
            open();
            expect(screen.getByTestId('row-actions-backdrop').className).toContain('z-[65]');
            expect(screen.getByRole('menu').className).toContain('z-[70]');
        });

        it('keeps the default z-50 when not elevated', () => {
            render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" />);
            open();
            expect(screen.getByRole('menu').className).toContain('z-50');
        });

        it('Escape inside the menu prevents default so a SidePanel behind it stays open', () => {
            render(<RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" />);
            open();
            const notPrevented = fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
            expect(notPrevented).toBe(false);
        });

        it('Escape closes only the menu when rendered inside an open SidePanel', () => {
            const onClose = vi.fn();
            render(
                <SidePanel isOpen onClose={onClose} title="Panel" closeLabel="Cerrar">
                    <RowActionsMenu items={items()} onSelect={() => {}} triggerLabel="Acciones" elevated />
                </SidePanel>
            );
            open();
            expect(screen.getByRole('menu')).toBeInTheDocument();
            fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
            expect(screen.queryByRole('menu')).not.toBeInTheDocument();
            expect(onClose).not.toHaveBeenCalled();
            expect(screen.getByRole('dialog')).toBeInTheDocument();
            // Sin menu abierto, Esc si cierra el panel.
            fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
            expect(onClose).toHaveBeenCalledTimes(1);
        });
    });
});
