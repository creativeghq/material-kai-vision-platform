import type { DrawingSetSaved } from '@/components/features/scenestudio/KitchenDrawingsDialog';
import type { SceneProduct } from '@/services/sceneStudioService';

export interface SceneRenderedEvent {
  image_url: string;
  label: string;
  credits_used: number;
  kind: 'full' | 'object_edit' | 'area_edit' | 'elevation';
}

export interface SceneEditorProps {
  sceneId: string;
  pinned?: SceneProduct[];
  onRendered?(event: SceneRenderedEvent): void;
  onDrawingSetSaved?(saved: DrawingSetSaved): void;
  onWalkthroughVideo?(video: { id: string; video_url: string; label: string }): void;
  onBeforeAfter?(beforeUrl: string, afterUrl: string): void;
  intent?: SceneIntent;
}

export interface SceneIntent {
  mode: 'view' | 'plan' | 'walk' | 'tour' | 'make_3d' | 'find_similar' | 'drawings' | 'render' | 'record_walkthrough' | 'photograph' | 'bake_light';
  object_id: string | null;
  room_id?: string | null;
  fronts?: FrontsState;
  sun_hour?: number;
  night?: boolean;
  style?: string;
  style_reference_url?: string;
  save?: boolean;
  set?: 'assembly' | 'elevations';
  render?: boolean;
  from_photo?: boolean;
  level?: number | 'all';
  exterior?: boolean;
  nonce: number;
}

export type FrontsState = 'closed' | 'half' | 'open';
export type DrawingsSetKind = 'drawings' | 'assembly' | 'elevations';
