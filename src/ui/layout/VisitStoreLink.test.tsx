import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { VisitStoreLink } from './VisitStoreLink';

describe('VisitStoreLink', () => {
    it('apunta a la landing publica de la tienda', () => {
        render(<VisitStoreLink />);
        const link = screen.getByRole('link', { name: /Visitar tienda/ });
        expect(link).toHaveAttribute('href', '/');
    });

    it('abre en una pestaña nueva sin exponer window.opener', () => {
        render(<VisitStoreLink />);
        const link = screen.getByRole('link', { name: /Visitar tienda/ });
        expect(link).toHaveAttribute('target', '_blank');
        expect(link.getAttribute('rel')).toContain('noopener');
        expect(link.getAttribute('rel')).toContain('noreferrer');
    });

    it('ejecuta onNavigate al hacer click (cierra el drawer movil)', () => {
        let called = false;
        render(<VisitStoreLink onNavigate={() => { called = true; }} />);
        screen.getByRole('link', { name: /Visitar tienda/ }).click();
        expect(called).toBe(true);
    });
});
