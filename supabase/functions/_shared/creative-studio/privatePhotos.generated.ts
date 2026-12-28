// GENERATED MIRROR of src/modules/creative-studio/privatePhotos.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** Photos that live in private storage travel as references and are signed only when shown or rendered. */

export type PrivatePhotoKind = 'property' | 'site' | 'plan';
const PREFIX: Record<PrivatePhotoKind, string> = { property: 'property-photo', site: 'site-photo', plan: 'room-plan' };

export const privatePhotoRef = (kind: PrivatePhotoKind, id: string, index?: number) => `${PREFIX[kind]}:${id}${index === undefined ? '' : `:${index}`}`;
export function privatePhoto(ref: string): { kind: PrivatePhotoKind; id: string; index: number } | null {
  const [, prefix, id, index] = /^([a-z]+-[a-z]+):([0-9a-f-]{36})(?::(\d{1,3}))?$/i.exec(ref) ?? [];
  const kind = (Object.keys(PREFIX) as PrivatePhotoKind[]).find((k) => PREFIX[k] === prefix);
  return kind ? { kind, id, index: Number(index ?? 0) } : null;
}
export const isPicturePath = (path: unknown): path is string => typeof path === 'string' && /\.(jpe?g|png|webp)$/i.test(path);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
export interface PhotoFile { bucket: string; path: string }

/** Finds the files behind the references that `db` may read; the service role must also pass the workspace. */
export async function findPrivatePhotos(db: Loose, refs: string[], workspaceId?: string): Promise<Map<string, PhotoFile>> {
  const wanted = refs.flatMap((ref) => { const p = privatePhoto(ref); return p ? [{ ref, ...p }] : []; });
  const out = new Map<string, PhotoFile>();
  const read = async (kind: PrivatePhotoKind, table: string, columns: string, scope: string, file: (row: Loose, index: number) => PhotoFile | null) => {
    const mine = wanted.filter((w) => w.kind === kind);
    if (!mine.length) return;
    let query = db.from(table).select(columns).in('id', [...new Set(mine.map((w) => w.id))]);
    if (workspaceId) query = query.eq(scope, workspaceId);
    const { data, error } = await query;
    if (error) throw new Error(`The photos could not be read: ${error.message}`);
    for (const w of mine) {
      const row = ((data ?? []) as Loose[]).find((r) => r.id === w.id);
      const found = row ? file(row, w.index) : null;
      if (found) out.set(w.ref, found);
    }
  };
  await Promise.all([
    read('property', 'property_photos', 'id, storage_bucket, storage_path', 'workspace_id', (r) => ({ bucket: r.storage_bucket || 'property-media', path: r.storage_path })),
    read('site', 'project_site_logs', 'id, photo_paths, projects!inner(workspace_id)', 'projects.workspace_id', (r, i) => (isPicturePath(r.photo_paths?.[i]) ? { bucket: 'pdf-documents', path: r.photo_paths[i] } : null)),
    read('plan', 'project_rooms', 'id, plan_storage_bucket, plan_storage_path, projects!inner(workspace_id)', 'projects.workspace_id', (r) => (isPicturePath(r.plan_storage_path) ? { bucket: r.plan_storage_bucket || 'pdf-documents', path: r.plan_storage_path } : null)),
  ]);
  return out;
}

export async function signPrivatePhotos(db: Loose, refs: string[], workspaceId?: string): Promise<Map<string, string>> {
  const files = await findPrivatePhotos(db, refs, workspaceId);
  const out = new Map<string, string>();
  await Promise.all([...files].map(async ([ref, file]) => {
    const { data } = await db.storage.from(file.bucket).createSignedUrl(file.path, 3600);
    if (data?.signedUrl) out.set(ref, data.signedUrl);
  }));
  return out;
}
