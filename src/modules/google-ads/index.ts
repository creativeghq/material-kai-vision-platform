import { lazyWithRetry as lazy } from '@/utils/lazyWithRetry';
import manifest from './manifest.json';
import type { ModuleDefinition, ModuleManifest } from '../_core';

const GoogleAdsPage = lazy(() =>
  import('./pages/GoogleAdsPage').then(m => ({ default: m.GoogleAdsPage })),
);

const definition: ModuleDefinition = {
  manifest: manifest as ModuleManifest,
  routes: [
    { path: '/google-ads', component: GoogleAdsPage },
  ],
  navItems: [],
};

export default definition;
