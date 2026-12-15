import { describe, it, expect, afterEach } from 'vitest';
import { render, renderHook } from '@testing-library/react';
import { usePanelTheme } from './usePanelTheme';

const html = () => document.documentElement;
const count = () => Array.from(html().classList).filter((c) => c === 'theme-panel').length;

afterEach(() => html().classList.remove('theme-panel'));

describe('usePanelTheme', () => {
    it('agrega theme-panel a <html> al montar', () => {
        renderHook(() => usePanelTheme());
        expect(html().classList.contains('theme-panel')).toBe(true);
    });

    it('lo quita al desmontar', () => {
        const { unmount } = renderHook(() => usePanelTheme());
        unmount();
        expect(html().classList.contains('theme-panel')).toBe(false);
    });

    it('mount/unmount/mount deja exactamente una clase y luego ninguna', () => {
        const a = renderHook(() => usePanelTheme());
        a.unmount();
        const b = renderHook(() => usePanelTheme());
        expect(count()).toBe(1);
        b.unmount();
        expect(count()).toBe(0);
    });

    it('la clase va en <html>, no en un contenedor', () => {
        const Probe = () => {
            usePanelTheme();
            return <div data-testid="layout" />;
        };
        const { container } = render(<Probe />);
        expect(container.querySelector('.theme-panel')).toBeNull();
        expect(document.body.classList.contains('theme-panel')).toBe(false);
    });
});
