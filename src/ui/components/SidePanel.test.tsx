import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { SidePanel } from './SidePanel';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const setup = (props: Partial<React.ComponentProps<typeof SidePanel>> = {}) => {
    const onClose = vi.fn();
    const utils = render(
        <SidePanel isOpen onClose={onClose} title="Pedido PED-0025" closeLabel="Cerrar" footer={<button>Footer action</button>} {...props}>
            <button>First inside</button>
            <button>Last inside</button>
        </SidePanel>
    );
    return { onClose, ...utils };
};

afterEach(() => { document.body.style.overflow = ''; });

describe('SidePanel', () => {
    describe('open and label', () => {
        it('renders a modal dialog labelled by its title, portaled to document.body', () => {
            const { container } = setup();
            const dialog = screen.getByRole('dialog');
            expect(dialog).toHaveAttribute('aria-modal', 'true');
            const labelId = dialog.getAttribute('aria-labelledby');
            expect(labelId).toBeTruthy();
            expect(document.getElementById(labelId!)).toHaveTextContent('Pedido PED-0025');
            expect(container.contains(dialog)).toBe(false);
            expect(document.body.contains(dialog)).toBe(true);
        });

        it('renders children and footer', () => {
            setup();
            expect(screen.getByText('First inside')).toBeInTheDocument();
            expect(screen.getByText('Footer action')).toBeInTheDocument();
        });

        it('uses literal fixed right-aligned layout above the sidebar and never max-w-md', () => {
            setup();
            const cls = screen.getByRole('dialog').className;
            for (const token of ['fixed', 'inset-y-0', 'right-0', 'w-full', 'md:w-[36rem]', 'z-[60]']) {
                expect(cls).toContain(token);
            }
            expect(cls).not.toContain('max-w-md');
        });
    });

    describe('closed', () => {
        it('renders nothing when closed and does not lock scroll', () => {
            setup({ isOpen: false });
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(document.body.style.overflow).toBe('');
        });
    });

    describe('close paths', () => {
        it('closes from the close button', () => {
            const { onClose } = setup();
            fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('closes on overlay click but not on panel click', () => {
            const { onClose } = setup();
            fireEvent.click(screen.getByRole('dialog'));
            expect(onClose).not.toHaveBeenCalled();
            fireEvent.click(screen.getByTestId('side-panel-overlay'));
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('closes on Escape', () => {
            const { onClose } = setup();
            fireEvent.keyDown(screen.getByText('First inside'), { key: 'Escape' });
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('ignores Escape when a child already handled it (defaultPrevented)', () => {
            const onClose = vi.fn();
            render(
                <SidePanel isOpen onClose={onClose} title="T" closeLabel="Cerrar">
                    <button onKeyDown={e => { if (e.key === 'Escape') e.preventDefault(); }}>Menu item</button>
                </SidePanel>
            );
            fireEvent.keyDown(screen.getByText('Menu item'), { key: 'Escape' });
            expect(onClose).not.toHaveBeenCalled();
        });
    });

    describe('focus handling', () => {
        it('moves initial focus to the close button', () => {
            setup();
            expect(screen.getByRole('button', { name: 'Cerrar' })).toHaveFocus();
        });

        it('traps Tab from the last focusable to the first', () => {
            setup();
            const close = screen.getByRole('button', { name: 'Cerrar' });
            const last = screen.getByText('Footer action');
            last.focus();
            fireEvent.keyDown(last, { key: 'Tab' });
            expect(close).toHaveFocus();
        });

        it('traps Shift+Tab from the first focusable to the last', () => {
            setup();
            const close = screen.getByRole('button', { name: 'Cerrar' });
            close.focus();
            fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
            expect(screen.getByText('Footer action')).toHaveFocus();
        });

        it('does not hijack Tab in the middle of the panel', () => {
            setup();
            const mid = screen.getByText('First inside');
            mid.focus();
            const notPrevented = fireEvent.keyDown(mid, { key: 'Tab' });
            expect(notPrevented).toBe(true);
        });

        it('restores focus to the opener when closing', () => {
            const Host = () => {
                const [open, setOpen] = useState(false);
                return (
                    <>
                        <button onClick={() => setOpen(true)}>Opener</button>
                        <SidePanel isOpen={open} onClose={() => setOpen(false)} title="T" closeLabel="Cerrar">content</SidePanel>
                    </>
                );
            };
            render(<Host />);
            const opener = screen.getByText('Opener');
            opener.focus();
            fireEvent.click(opener);
            expect(screen.getByRole('dialog')).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(opener).toHaveFocus();
        });
    });

    describe('focus stays inside after clicking non-focusable content (W2)', () => {
        it('click on panel text then Escape still closes the panel', async () => {
            const user = userEvent.setup();
            const onClose = vi.fn();
            render(
                <SidePanel isOpen onClose={onClose} title="T" closeLabel="Cerrar">
                    <p>Texto plano</p>
                </SidePanel>
            );
            await user.click(screen.getByText('Texto plano'));
            expect(screen.getByRole('dialog')).toHaveFocus();
            await user.keyboard('{Escape}');
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('after clicking panel text, Tab and Shift+Tab stay trapped inside the dialog', async () => {
            const user = userEvent.setup();
            setup();
            await user.click(screen.getByRole('dialog'));
            await user.tab({ shift: true });
            expect(screen.getByText('Footer action')).toHaveFocus();
            await user.tab();
            expect(screen.getByRole('button', { name: 'Cerrar' })).toHaveFocus();
        });
    });

    describe('accessible name (W3)', () => {
        it('titleId labels the dialog with ONLY that node, not the whole title block', () => {
            render(
                <SidePanel
                    isOpen onClose={vi.fn()} closeLabel="Cerrar" titleId="custom-title"
                    title={<div><span>Badge</span><h2 id="custom-title">Cliente Uno</h2><p>metadata larga</p></div>}
                >
                    x
                </SidePanel>
            );
            expect(screen.getByRole('dialog', { name: 'Cliente Uno' })).toBeInTheDocument();
        });
    });

    describe('body scroll lock', () => {
        it('locks body scroll while open and restores it on close/unmount', () => {
            document.body.style.overflow = 'auto';
            const { rerender, onClose } = setup();
            expect(document.body.style.overflow).toBe('hidden');
            rerender(<SidePanel isOpen={false} onClose={onClose} title="x" closeLabel="Cerrar">y</SidePanel>);
            expect(document.body.style.overflow).toBe('auto');
        });
    });
});
