import { jsonResponse } from '../../_shared/http.ts';
import { labelHosts, labelHostsCeiling, unlabelledHosts } from './sources.ts';
import { websiteCaller } from './website-caller.ts';
import { aiCitedEvidence } from './link-prospects.ts';

export async function handleSourceKinds(req: Request, body: any): Promise<Response> {
  const caller = await websiteCaller(req, body);
  if (caller instanceof Response) return caller;
  const { db, userId, website } = caller;
  const cited = await aiCitedEvidence(db, website.id, 40);
  if (!cited.length) return jsonResponse({ success: false, status: 'no_data', error: 'No assistant has cited a source for this website yet.' }, 409);
  if (body.estimate === true) {
    const open = await unlabelledHosts(db, cited.map((c) => c.host));
    return jsonResponse({ success: true, data: { hosts: open.length, max_credits: Math.ceil(await labelHostsCeiling(db, open.length)) } });
  }
  const r = await labelHosts(db, cited, { userId, workspaceId: website.workspace_id, opType: 'seo_source_labels' });
  if (r.failed && !r.kinds.size) return jsonResponse({ success: false, error: `The sources could not be labelled: ${r.failed}` }, 502);
  return jsonResponse({ success: true, data: { hosts: cited.length, labelled: r.kinds.size, credits_used: r.credits, warning: r.failed ?? null } });
}
