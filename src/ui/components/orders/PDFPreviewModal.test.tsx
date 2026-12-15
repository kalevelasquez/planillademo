import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PDFPreviewModal } from './PDFPreviewModal';

describe('PDFPreviewModal layering', () => {
    beforeEach(() => {
        Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
        URL.revokeObjectURL = vi.fn();
    });

    it('renders above the dispatch SidePanel (z-[100])', () => {
        render(<PDFPreviewModal blobUrl="blob:x" orderNumber="PED-1" onClose={() => {}} />);
        const dialog = screen.getByRole('dialog');
        expect(dialog.className).toContain('z-[100]');
        expect(dialog.className).not.toContain('z-50');
    });
});
