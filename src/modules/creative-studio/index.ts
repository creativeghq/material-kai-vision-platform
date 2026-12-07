import { lazyWithRetry as lazy } from '@/utils/lazyWithRetry';
import manifest from './manifest.json';
import type { ModuleDefinition, ModuleManifest } from '../_core';

const CreativeStudioPage = lazy(() =>
  import('./pages/CreativeStudioPage').then(m => ({ default: m.CreativeStudioPage })),
);

const definition: ModuleDefinition = {
  manifest: manifest as ModuleManifest,
  routes: [
    { path: '/creative-studio', component: CreativeStudioPage },
  ],
  navItems: [],
};

export default definition;
