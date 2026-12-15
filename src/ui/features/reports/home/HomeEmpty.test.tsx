import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { HomeEmpty } from './HomeEmpty';

describe('HomeEmpty', () => {
    it('mensaje de bienvenida minimo', () => {
        render(<HomeEmpty />);
        expect(screen.getByText('home.empty.title')).toBeInTheDocument();
        expect(screen.getByText('home.empty.description')).toBeInTheDocument();
    });
});
