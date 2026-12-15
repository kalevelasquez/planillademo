import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const lang = vi.hoisted(() => ({ current: 'es' }));
vi.mock('react-i18next', async () => {
    const { mockT } = await import('../../dispatch/dispatchTestUtils');
    return { useTranslation: () => ({ t: mockT, i18n: { language: lang.current } }) };
});

import { HomeGreeting } from './HomeGreeting';

const utc = (s: string) => new Date(s);

beforeEach(() => { lang.current = 'es'; });

describe('HomeGreeting', () => {
    it('manana SV: saludo con el primer nombre y fecha larga capitalizada', () => {
        // 15:00Z = 09:00 SV
        render(<HomeGreeting now={utc('2026-12-14T15:00:00Z')} updatedAt={null} fullName="Claudia Pérez" />);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('home.greeting.morning|name=Claudia');
        expect(screen.getByText('Lunes 14 de diciembre de 2026')).toBeInTheDocument();
    });

    it('la hora y la fecha son de SV, no del navegador (02:00Z = 20:00 SV del dia 14)', () => {
        render(<HomeGreeting now={utc('2026-12-15T02:00:00Z')} updatedAt={null} fullName="Claudia" />);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('home.greeting.night|name=Claudia');
        expect(screen.getByText('Lunes 14 de diciembre de 2026')).toBeInTheDocument();
    });

    it('tarde SV (18:00Z = 12:00 SV)', () => {
        render(<HomeGreeting now={utc('2026-12-14T18:00:00Z')} updatedAt={null} fullName="Ana" />);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('home.greeting.afternoon|name=Ana');
    });

    it('sin nombre: solo el saludo', () => {
        render(<HomeGreeting now={utc('2026-12-14T15:00:00Z')} updatedAt={null} fullName={null} />);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^home\.greeting\.morningNoName$/);
        render(<HomeGreeting now={utc('2026-12-14T15:00:00Z')} updatedAt={null} fullName="   " />);
        expect(screen.getAllByRole('heading', { level: 1 })[1]).toHaveTextContent(/^home\.greeting\.morningNoName$/);
    });

    it('sin boton Refrescar y con "se actualiza solo"', () => {
        render(<HomeGreeting now={utc('2026-12-14T15:00:00Z')} updatedAt={utc('2026-12-14T15:05:00Z')} fullName="Claudia" />);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(screen.queryByText(/Refrescar/i)).not.toBeInTheDocument();
        expect(screen.getByText('home.autoRefresh')).toBeInTheDocument();
    });

    it('"Actualizado a la h:mm" usa la hora SV de 12 horas del ultimo refresh exitoso; count = hora de 12', () => {
        // 15:05Z = 9:05 a. m. SV ; 19:30Z = 1:30 p. m. SV
        const { rerender } = render(<HomeGreeting now={utc('2026-12-14T15:10:00Z')} updatedAt={utc('2026-12-14T15:05:00Z')} fullName="C" />);
        expect(screen.getByText('home.updated|count=9,time=9:05 a. m.')).toBeInTheDocument();
        rerender(<HomeGreeting now={utc('2026-12-14T19:40:00Z')} updatedAt={utc('2026-12-14T19:30:00Z')} fullName="C" />);
        expect(screen.getByText('home.updated|count=1,time=1:30 p. m.')).toBeInTheDocument();
    });

    it('en: AM/PM', () => {
        lang.current = 'en';
        render(<HomeGreeting now={utc('2026-12-14T19:40:00Z')} updatedAt={utc('2026-12-14T19:16:00Z')} fullName="C" />);
        expect(screen.getByText('home.updated|count=1,time=1:16 PM')).toBeInTheDocument();
    });

    it('sin ningun refresh exitoso aun no muestra "Actualizado" pero si "se actualiza solo"', () => {
        render(<HomeGreeting now={utc('2026-12-14T15:00:00Z')} updatedAt={null} fullName="C" />);
        expect(screen.queryByText(/home\.updated/)).not.toBeInTheDocument();
        expect(screen.getByText('home.autoRefresh')).toBeInTheDocument();
    });

    it('en: fecha en ingles', () => {
        lang.current = 'en';
        render(<HomeGreeting now={utc('2026-12-14T15:00:00Z')} updatedAt={null} fullName="Claudia" />);
        expect(screen.getByText('Monday, December 14, 2026')).toBeInTheDocument();
    });
});
