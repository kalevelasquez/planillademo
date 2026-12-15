import { test, expect } from '@playwright/test';
import { loginAs } from './fixtures/auth';

/**
 * IMPL-2 — Panel de Indicadores y Listado de Empleados. Spec de solo lectura (sin
 * creación de datos), no necesita limpieza al final.
 */
test.describe('Empleados — Listado e Indicadores (IMPL-2)', () => {
    test('el Preparador puede ver el listado de empleados con sus indicadores', async ({ page }) => {
        await loginAs(page, 'preparador');
        await page.goto('/planilla/empleados');

        // R7a: encabezado propio de la pagina (sin el header compartido) y 4 KPIs nuevos.
        await expect(page.getByRole('heading', { level: 1, name: 'Empleados' })).toBeVisible();
        await expect(page.getByText('En planilla', { exact: true })).toBeVisible();
        await expect(page.getByText('Por departamento', { exact: true })).toBeVisible();
        await expect(page.getByText('Anticipos activos', { exact: true })).toBeVisible();
        await expect(page.getByText('Nuevos', { exact: true })).toBeVisible();
        // El Estado arranca en "Activos".
        await expect(page.getByRole('combobox', { name: 'Estado' })).toHaveValue('activo');
    });
});

/**
 * Auditoría crítica, 7ª pasada — hallazgo menor: el filtro de búsqueda se perdía al volver
 * del detalle de un empleado (estado local, nunca releído del store al remontar la lista).
 * Spec de solo lectura (no crea datos, no necesita limpieza).
 */
test.describe('Empleados — el filtro de búsqueda sobrevive a navegar al detalle y volver', () => {
    test('el texto buscado sigue en el input después de abrir un empleado y volver', async ({ page }) => {
        await loginAs(page, 'preparador');
        await page.goto('/planilla/empleados');

        const searchBox = page.getByPlaceholder('Buscar por nombre, cargo, departamento o código...'); // mismo texto en R7a (empleados.lista.filtros.buscar)
        await searchBox.fill('a');
        await page.waitForTimeout(500); // debounce de 300ms + margen para que la tabla se re-renderice

        const primeraFila = page.getByRole('row').nth(1);
        await expect(primeraFila).toBeVisible();
        await primeraFila.click();

        await expect(page).toHaveURL(/\/planilla\/empleados\/[^/]+$/);

        await page.getByRole('link', { name: 'Empleados' }).click();
        await expect(page).toHaveURL(/\/planilla\/empleados$/);

        await expect(page.getByPlaceholder('Buscar por nombre, cargo, departamento o código...')).toHaveValue('a');
    });
});
