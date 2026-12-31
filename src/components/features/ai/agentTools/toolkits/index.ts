import type { ToolkitDefinition } from '../types';
import { EVERYDAY_TOOLKITS } from './everyday';
import { OFFICE_TOOLKITS } from './office';
import { CUSTOMERS_TOOLKITS } from './customers';
import { OPERATIONS_TOOLKITS } from './operations';
import { GROWTH_TOOLKITS } from './growth';
import { PROJECTS_TOOLKITS } from './projects';
import { GENERATION_TOOLKITS } from './generation';
import { SEO_TOOLKITS } from './seo';
import { CATALOGUE_TOOLKITS } from './catalogue';

/** Tools grouped so a whole capability is switched on at once. The order is the order on screen. */
export const TOOLKITS: ToolkitDefinition[] = [
  ...EVERYDAY_TOOLKITS,
  ...OFFICE_TOOLKITS,
  ...CUSTOMERS_TOOLKITS,
  ...OPERATIONS_TOOLKITS,
  ...GROWTH_TOOLKITS,
  ...PROJECTS_TOOLKITS,
  ...GENERATION_TOOLKITS,
  ...SEO_TOOLKITS,
  ...CATALOGUE_TOOLKITS,
];

/** Always-on toolkit IDs (cannot be disabled by the user). */
export const ALWAYS_ON_TOOLKIT_IDS = TOOLKITS.filter((t) => t.alwaysOn).map((t) => t.id);
