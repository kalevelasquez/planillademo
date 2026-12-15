import React, { Suspense } from 'react';
import { Skeleton } from '../../../components/Skeleton';
import { lazyWithRetry } from '../../../../utils/lazyWithRetry';
import type { SalesChartProps } from './SalesChartImpl';

// recharts se carga en un chunk aparte (solo cuando el panel de Ventas ya esta en pantalla).
const SalesChartImpl = lazyWithRetry(() => import('./SalesChartImpl'));

export const SalesChart: React.FC<SalesChartProps> = props => (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
        <SalesChartImpl {...props} />
    </Suspense>
);
