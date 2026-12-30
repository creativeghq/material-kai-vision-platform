/**
 * Core Material interface representing a material in the Material-KAI Vision Platform
 *
 * @interface Material
 * @description Defines the complete structure of a material entity with all its properties,
 * metadata, and relationships. This is the central data structure for material management.
 *
 * @example
 * ```typescript
 * const woodMaterial: Material = {
 *   id: "wood-oak-001",
 *   name: "Premium Oak Wood",
 *   description: "High-quality oak wood for premium applications",
 *   category: MaterialCategory.WOOD,
 *   properties: {
 *     density: 750,
 *     thermalConductivity: 0.16
 *   },
 *   metadata: {
 *     finish: "natural",
 *     application: "interior"
 *   },
 *   standards: ["ISO 13061", "ASTM D143"],
 *   createdAt: "2024-01-01T00:00:00Z",
 *   updatedAt: "2024-01-01T00:00:00Z"
 * };
 * ```
 */
export interface Material {
  /** Unique identifier for the material */
  id: string;
  /** Display name of the material */
  name: string;
  /** Detailed description of the material */
  description: string;
  /** Material category (wood, metal, plastic, etc.) */
  category: string;
  /** Physical and mechanical properties of the material */
  properties: MaterialProperties;
  /** Additional metadata for customization and configuration */
  metadata: {
    /** Surface finish type (matte, glossy, etc.) */
    finish?: string;
    /** Size classification (small, medium, large, custom) */
    size?: string;
    /** Installation method (adhesive, mechanical, etc.) */
    installationMethod?: string;
    /** Application area (interior, exterior, industrial) */
    application?: string;
    /** Additional custom properties */
    [key: string]: unknown;
  };
  /** Industry standards and certifications */
  standards: string[];
  /** ISO 8601 timestamp of creation */
  createdAt: string;
  /** ISO 8601 timestamp of last update */
  updatedAt: string;
  /** Optional thumbnail image URL */
  thumbnailUrl?: string;
  /** Optional primary image URL */
  imageUrl?: string;
  /** Custom metadata field values */
  metafieldValues?: MetafieldValue[];
  /** Associated image gallery */
  images?: MaterialImage[];
  /** Related materials and alternatives */
  relationships?: MaterialRelationship[];
}

export interface MaterialProperties {
  density?: number;
  thermalConductivity?: number;
  yieldStrength?: number;
  tensileStrength?: number;
  [key: string]: unknown;
}

export interface MaterialRelationship {
  id: string;
  type: 'compatible' | 'alternative' | 'component' | 'similar';
  targetMaterialId: string;
  description?: string;
}

export interface MetafieldValue {
  id: string;
  key: string;
  value: string;
  type: 'text' | 'number' | 'boolean' | 'url' | 'date';
}

export interface MaterialImage {
  id: string;
  url: string;
  alt?: string;
  caption?: string;
  isPrimary?: boolean;
}

/**
 * Material category enum — includes both the 10 DB upload categories
 * and legacy physical-material types for backwards compatibility.
 */
export enum MaterialCategory {
  // DB upload categories (material_categories). Held complete by categoryVocabRegistry.test.ts.
  TILES = 'tiles',
  WOOD = 'wood',
  DECOR = 'decor',
  FURNITURE = 'furniture',
  GENERAL_MATERIALS = 'general_materials',
  PAINT_WALL_DECOR = 'paint_wall_decor',
  HEATING = 'heating',
  SANITARY = 'sanitary',
  KITCHEN = 'kitchen',
  LIGHTING = 'lighting',
  BUILDING_MATERIALS = 'building_materials',
  WELLNESS = 'wellness',
  OPENINGS = 'openings',
  ELECTRICAL = 'electrical',
  PLUMBING = 'plumbing',
  HVAC = 'hvac',
  PANEL_BOARDS = 'panel_boards',
  DRYWALL = 'drywall',
  INSULATION = 'insulation',
  HARDWARE = 'hardware',
  TOOLS = 'tools',
  APPLIANCES = 'appliances',
  VINYL_FLOORING = 'vinyl_flooring',
  // Legacy physical-material types (kept for backwards compat)
  METAL = 'metal',
  PLASTIC = 'plastic',
  CERAMIC = 'ceramic',
  GLASS = 'glass',
  FABRIC = 'fabric',
  STONE = 'stone',
  COMPOSITE = 'composite',
}

/**
 * Helper functions to extract filter options from MATERIAL_CATEGORIES
 * These provide static data for UI filtering components
 */

// MoodBoard interface for material collections
export interface MoodBoard {
  id: string;
  userId: string;
  title: string;
  description?: string;
  isPublic: boolean;
  items: MoodBoardItem[];
  createdAt: Date;
  updatedAt: Date;
  /** Project Workspace linkage (Phase 1). Null for standalone moodboards. */
  projectId?: string | null;
  /** Project room linkage. Only meaningful when projectId is set. */
  roomId?: string | null;
  /** Lifecycle status. 'completed' lets the storage-retention sweep purge the
   *  board's regenerable sheet PDFs (they rebuild on open). Defaults to 'active'. */
  status?: 'active' | 'completed' | 'archived';
  /** Set by the dormancy cron when an idle board is scheduled for hard-deletion; surfaced in-app
   *  as an at-risk badge + "Keep active" rescue so a user isn't silently deleted. */
  deletionScheduledAt?: string | null;
  /** The board's public ADDRESS. `/board/<token>`, so rotating it revokes every link sent. */
  publicShareToken?: string | null;
}

export interface MoodBoardItem {
  id: string;
  moodboard_id: string;
  material_id: string | null;
  notes?: string;
  position: number;
  added_at: string;
  // Media fields (set when material_id is null)
  media_url?: string;
  media_type?: 'image' | 'video';
  media_title?: string;
  material?: {
    id: string;
    name: string;
    category: string;
    thumbnail_url?: string;
    properties: Record<string, unknown>;
  };
}

export interface ProcessingJob {
  id: string;
  user_id: string;
  job_type: 'recognition' | '3d_reconstruction' | 'batch_analysis';
  input_data: Record<string, unknown>;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  priority?: number;
  created_at?: string;
  updated_at?: string;
  [key: string]: unknown;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: string;
}



// Advanced utility types
export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};


// Database operation result types
export type QueryResult<T> = {
  data: T[];
  count: number;
  error: string | null;
  page?: number;
  limit?: number;
  hasMore?: boolean;
};

