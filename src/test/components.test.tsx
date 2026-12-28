/**
 * UI Component Tests
 * 
 * Tests for React UI components (Button, Toggle, Input, etc.)
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { Button } from '../renderer/components/ui/Button';
import { Toggle } from '../renderer/components/ui/Toggle';

// Mock the theme hook
vi.mock('../renderer/theme', () => ({
    useTheme: () => ({
        colors: {
            accent: { primary: '#0066cc' },
            background: { primary: '#ffffff', elevated: '#f5f5f5' },
            ink: { darkest: '#000000', medium: '#666666', faint: '#cccccc' },
            semantic: { error: '#cc0000' },
            shadow: { medium: '0 2px 4px rgba(0,0,0,0.1)' },
        },
        tokens: {
            fontSize: { xs: '12px', sm: '14px', md: '16px' },
            spacing: { sm: '8px' },
            borderRadius: { md: '4px', full: '9999px' },
            brushStroke: { thin: '1px' },
            fontWeight: { medium: 500, semibold: 600 },
            // The label face and its tracking: Button reads both.
            fontFamily: { label: 'sans-serif', body: 'sans-serif', mono: 'monospace' },
            letterSpacing: { label: '0.16em', wide: '0.2em' },
            transition: { fast: '0.2s' },
        },
    }),
}));

describe('UI Components', () => {
    describe('Button Component', () => {
        it('should render with text', () => {
            render(React.createElement(Button, null, 'Click Me'));
            expect(screen.getByText('Click Me')).toBeDefined();
        });

        it('should call onClick when clicked', async () => {
            const handleClick = vi.fn();
            const user = userEvent.setup();

            render(React.createElement(Button, { onClick: handleClick }, 'Click'));
            await user.click(screen.getByText('Click'));

            expect(handleClick).toHaveBeenCalledOnce();
        });

        it('should be disabled when disabled prop is true', () => {
            render(React.createElement(Button, { disabled: true }, 'Disabled'));
            const button = screen.getByText('Disabled').closest('button');

            expect(button?.disabled).toBe(true);
        });

        it('should not call onClick when disabled', async () => {
            const handleClick = vi.fn();
            const user = userEvent.setup();

            render(React.createElement(Button, { onClick: handleClick, disabled: true }, 'Disabled'));

            try {
                await user.click(screen.getByText('Disabled'));
            } catch {
                // Click on disabled button might throw
            }

            expect(handleClick).not.toHaveBeenCalled();
        });

        it('should render with different variants', () => {
            const { rerender } = render(React.createElement(Button, { variant: 'primary' }, 'Primary'));
            expect(screen.getByText('Primary')).toBeDefined();

            rerender(React.createElement(Button, { variant: 'secondary' }, 'Secondary'));
            expect(screen.getByText('Secondary')).toBeDefined();

            rerender(React.createElement(Button, { variant: 'danger' }, 'Danger'));
            expect(screen.getByText('Danger')).toBeDefined();
        });
    });

    describe('Toggle Component', () => {
        it('should render in unchecked state', () => {
            const handleChange = vi.fn();
            const { container } = render(React.createElement(Toggle, { checked: false, onChange: handleChange }));

            // Component should be rendered (container has the div)
            expect(container.firstChild).toBeDefined();
        });

        it('should call onChange when clicked', async () => {
            const handleChange = vi.fn();
            const user = userEvent.setup();

            const { container } = render(React.createElement(Toggle, { checked: false, onChange: handleChange }));

            const toggle = container.firstChild as HTMLElement;
            await user.click(toggle);

            expect(handleChange).toHaveBeenCalledWith(true);
        });

        it('should render with label', () => {
            const handleChange = vi.fn();
            render(React.createElement(Toggle, {
                checked: false,
                onChange: handleChange,
                label: 'Enable feature'
            }));

            expect(screen.getByText('Enable feature')).toBeDefined();
        });

        it('should not call onChange when disabled', async () => {
            const handleChange = vi.fn();
            const user = userEvent.setup();

            const { container } = render(React.createElement(Toggle, {
                checked: false,
                onChange: handleChange,
                disabled: true
            }));

            const toggle = container.firstChild as HTMLElement;
            await user.click(toggle);

            expect(handleChange).not.toHaveBeenCalled();
        });
    });
});
