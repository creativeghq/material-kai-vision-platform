import { lazyWithRetry as lazy } from '@/utils/lazyWithRetry';
import manifest from './manifest.json';
import type { ModuleDefinition, ModuleManifest } from '../_core';

const ShowroomScenesPage = lazy(() =>
  import('./pages/ShowroomScenesPage').then(m => ({ default: m.ShowroomScenesPage })),
);
const ShowroomSceneDetailPage = lazy(() =>
  import('./pages/ShowroomSceneDetailPage').then(m => ({ default: m.ShowroomSceneDetailPage })),
);

const definition: ModuleDefinition = {
  manifest: manifest as ModuleManifest,
  routes: [
    { path: '/showroom-scenes', component: ShowroomScenesPage },
    { path: '/showroom-scenes/:sceneId', component: ShowroomSceneDetailPage },
  ],
  navItems: [],
};

export default definition;
