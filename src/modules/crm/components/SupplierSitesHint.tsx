import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, KeyRound } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { httpUrlOrNull } from '@/utils/safeUrl';
import { filterUrl } from '@/components/core/filters/filterUrl';
import { CRM_COMPANY_FILTER_KEY } from '@/modules/crm/routes';
import { supplierSitesService, type SupplierSite } from '@/modules/crm/services/supplierSitesService';

const SHOWN = 5;

export const SupplierSitesHint: React.FC<{ query: string }> = ({ query }) => {
  const { activeWorkspaceId } = useWorkspace();
  const { can } = usePermissions();
  const allowed = can('crm.view') || can('finance.operate');
  const [sites, setSites] = useState<SupplierSite[]>([]);
  const [failed, setFailed] = useState(false);
  const q = query.trim();

  useEffect(() => {
    setFailed(false);
    if (!allowed || !activeWorkspaceId || q.length < 3) { setSites([]); return; }
    let live = true;
    const timer = setTimeout(() => {
      supplierSitesService.list(activeWorkspaceId, { query: q })
        .then((rows) => { if (live) setSites(rows); })
        .catch(() => { if (live) { setSites([]); setFailed(true); } });
    }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [allowed, activeWorkspaceId, q]);

  if (failed) return <p className="text-xs text-muted-foreground">Supplier sites could not be checked for this search.</p>;
  if (sites.length === 0) return null;
  return (
    <Card>
      <CardHeader className="border-b border-hairline px-5 py-3">
        <CardTitle className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-muted-foreground" /> Suppliers We Buy From Online</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <ul className="divide-y divide-hairline">
          {sites.slice(0, SHOWN).map((s) => {
            const href = httpUrlOrNull(s.url);
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
                <Link to={`/crm/companies/${s.company_id}?tab=details`} className="font-semibold hover:underline">{s.label || s.company}</Link>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.sells || s.categories.map((c) => c.name).join(', ')}</span>
                {href && (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[hsl(var(--accent-text))] hover:underline">
                    Open Site <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
        {sites.length > SHOWN && (
          <p className="border-t border-hairline px-5 py-2.5 text-xs">
            <Link to={filterUrl('/crm?tab=companies', CRM_COMPANY_FILTER_KEY, { b2b_login: 'yes' })} className="text-[hsl(var(--accent-text))] hover:underline">See all companies with a B2B login</Link>
          </p>
        )}
      </CardContent>
    </Card>
  );
};
