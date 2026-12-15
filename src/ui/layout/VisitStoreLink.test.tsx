import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { VisitStoreLink } from './VisitStoreLink';

describe('VisitStoreLink', () => {
    it('apunta a la landing publica de la tienda', () => {
        render(<VisitStoreLink />);
        const link = screen.getByRole('link', { name: /Tienda en línea/ });
        expect(link).toHaveAttribute('href', '/');
    });

    it('abre en una pestaña nueva sin exponer window.opener', () => {
        render(<VisitStoreLink />);
        const link = screen.getByRole('link', { name: /Tienda en línea/ });
        expect(link).toHaveAttribute('target', '_blank');
        expect(link.getAttribute('rel')).toContain('noopener');
        expect(link.getAttribute('rel')).toContain('noreferrer');
    });

    it('ejecuta onNavigate al hacer click (cierra el drawer movil)', () => {
        let called = false;
        render(<VisitStoreLink onNavigate={() => { called = true; }} />);
        screen.getByRole('link', { name: /Tienda en línea/ }).click();
        expect(called).toBe(true);
    });

    it('variante sidebar usa colores legibles sobre fondo oscuro (sin text-text-secondary)', () => {
        render(<VisitStoreLink variant="sidebar" />);
        const cls = screen.getByRole('link', { name: /Tienda en línea/ }).className;
        expect(cls).toContain('text-sidebar-fg');
        expect(cls).not.toContain('text-text-secondary');
    });

    it('variante por defecto conserva el estilo claro', () => {
        render(<VisitStoreLink />);
        expect(screen.getByRole('link', { name: /Tienda en línea/ }).className).toContain('text-text-secondary');
    });
});
