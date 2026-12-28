// GENERATED MIRROR of src/lib/scene/gltfMetalness.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

interface GltfMaterialDef { pbrMetallicRoughness?: { metallicFactor?: number; metallicRoughnessTexture?: unknown } }
interface LoadedMaterial { metalness?: number; metalnessMap?: unknown }

export function unstatedMetal(def: GltfMaterialDef | undefined, material: LoadedMaterial): boolean {
  if (material.metalnessMap || material.metalness === undefined || material.metalness === 0) return false;
  if (!def) return material.metalness === 1;
  const pbr = def.pbrMetallicRoughness;
  return !pbr?.metallicRoughnessTexture && pbr?.metallicFactor === undefined;
}
