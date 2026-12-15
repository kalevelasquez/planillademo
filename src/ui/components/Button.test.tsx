import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Button } from './Button';
import buttonSource from './Button.tsx?raw';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const VARIANTS = [
    'primary', 'secondary', 'danger', 'ghost', 'info', 'warning', 'success',
    'outline-primary', 'outline-secondary', 'outline-danger', 'outline-warning', 'outline-info', 'outline-success',
    'soft', 'accent',
] as const;

// vitest sustituye los .css (incluso con ?raw) por vacio: se lee el archivo con fs.
const indexCss = readFileSync(resolve(__dirname, '../styles/index.css'), 'utf8');

describe('Button', () => {
    it.each(VARIANTS)('variante %s renderiza', (variant) => {
        render(<Button variant={variant}>ok</Button>);
        expect(screen.getByRole('button', { name: 'ok' })).toBeInTheDocument();
    });

    it('reenvia onClick, type y disabled', () => {
        const onClick = vi.fn();
        render(<Button type="submit" onClick={onClick}>go</Button>);
        const btn = screen.getByRole('button', { name: 'go' });
        expect(btn).toHaveAttribute('type', 'submit');
        fireEvent.click(btn);
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('disabled no dispara onClick', () => {
        const onClick = vi.fn();
        render(<Button disabled onClick={onClick}>x</Button>);
        const btn = screen.getByRole('button', { name: 'x' });
        expect(btn).toBeDisabled();
        fireEvent.click(btn);
        expect(onClick).not.toHaveBeenCalled();
    });

    it('soft usa papel + borde; accent usa accent-dark', () => {
        render(<><Button variant="soft">s</Button><Button variant="accent">a</Button></>);
        expect(screen.getByRole('button', { name: 's' }).className).toContain('bg-surface-paper');
        expect(screen.getByRole('button', { name: 's' }).className).toContain('border-border');
        expect(screen.getByRole('button', { name: 'a' }).className).toContain('bg-accent-dark');
    });

    it('el fuente no contiene colores crudos (blue-700|red-700|amber-500|hex en hover)', () => {
        expect(buttonSource).not.toMatch(/blue-700|red-700|amber-500/);
        expect(buttonSource).not.toMatch(/hover:bg-\[#/);
    });

    describe('secondary distinto de primary bajo el tema panel', () => {
        const panelBlock = () => indexCss.match(/html\.theme-panel\s*\{([^}]*)\}/)?.[1] ?? '';

        it('primary y secondary no comparten la misma superficie', () => {
            render(<><Button variant="primary">p</Button><Button variant="secondary">s</Button></>);
            const p = screen.getByRole('button', { name: 'p' }).className;
            const s = screen.getByRole('button', { name: 's' }).className;
            expect(p).toContain('bg-primary');
            expect(s).toContain('bg-btn-secondary');
            expect(s).not.toMatch(/(^|\s)bg-(primary|heading)(\s|$)/);
            expect(s).toContain('text-btn-secondary-fg');
            expect(s).toContain('border-btn-secondary-border');
            expect(s).toContain('hover:bg-btn-secondary-hover');
        });

        it('el tema panel redefine los tokens de secondary: papel + borde suave + texto heading', () => {
            const block = panelBlock();
            expect(block).toMatch(/--color-btn-secondary:\s*var\(--color-surface-paper\)/);
            expect(block).toMatch(/--color-btn-secondary-fg:\s*var\(--color-heading\)/);
            expect(block).toMatch(/--color-btn-secondary-border:\s*var\(--color-border\)/);
            expect(block).toMatch(/--color-btn-secondary-hover:\s*var\(--color-surface-hover\)/);
        });

        it('fuera del panel (tienda/auth) el default conserva el look previo: heading + texto blanco', () => {
            const theme = indexCss.match(/@theme\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
            expect(theme).toMatch(/--color-btn-secondary:\s*var\(--color-heading\)/);
            expect(theme).toMatch(/--color-btn-secondary-fg:\s*#ffffff/);
            expect(theme).toMatch(/--color-btn-secondary-border:\s*transparent/);
            expect(theme).toMatch(/--color-btn-secondary-hover:\s*var\(--color-primary-dark\)/);
        });
    });
});
