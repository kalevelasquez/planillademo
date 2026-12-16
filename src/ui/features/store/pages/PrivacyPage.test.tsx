import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PrivacyPage, { PRIVACY_CONTACT_EMAIL } from './PrivacyPage';

const renderPage = () =>
    render(
        <MemoryRouter initialEntries={['/privacidad']}>
            <PrivacyPage />
        </MemoryRouter>,
    );

describe('PrivacyPage', () => {
    it('muestra el titulo y la fecha de ultima actualizacion', () => {
        renderPage();
        expect(screen.getByRole('heading', { level: 1, name: 'Política de privacidad' })).toBeInTheDocument();
        expect(screen.getByText('Última actualización: 16 de diciembre de 2026')).toBeInTheDocument();
    });

    it('expone el correo de contacto como enlace mailto', () => {
        renderPage();
        const links = screen.getAllByRole('link', { name: PRIVACY_CONTACT_EMAIL });
        expect(PRIVACY_CONTACT_EMAIL).toBe('kalexis.velasquez@gmail.com');
        expect(links.length).toBeGreaterThan(0);
        for (const link of links) expect(link).toHaveAttribute('href', `mailto:${PRIVACY_CONTACT_EMAIL}`);
    });

    it('menciona como darse de baja de WhatsApp (BAJA, STOP, PARAR)', () => {
        renderPage();
        expect(screen.getByText(/BAJA/)).toBeInTheDocument();
        expect(screen.getByText(/STOP/)).toBeInTheDocument();
        expect(screen.getByText(/PARAR/)).toBeInTheDocument();
    });

    it('incluye las 8 secciones', () => {
        renderPage();
        expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(8);
    });
});
