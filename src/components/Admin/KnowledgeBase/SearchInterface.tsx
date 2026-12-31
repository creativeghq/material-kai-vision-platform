import React, { useState } from 'react';
import { Search, Clock, Edit, ExternalLink } from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { KBDocument } from '@/services/knowledgeBaseService';
import { supabase } from '@/integrations/supabase/client';
import { formatDate } from '@/utils/datetime';
import { humanizeLabel } from '@/utils/humanize';
import { getErrorMessage } from '@/utils/errorText';

interface SearchInterfaceProps {
  /** Open a document in the editor (from a search result click). */
  onOpen?: (docId: string) => void;
}

export const SearchInterface: React.FC<SearchInterfaceProps> = ({ onOpen }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<KBDocument[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchTime, setSearchTime] = useState<number>(0);
  const workspaceId = useWorkspace().activeWorkspaceId ?? '';

  const { toast } = useToast();

  const handleSearch = async () => {
    if (!query.trim() || !workspaceId) return;

    try {
      setIsSearching(true);
      const startTime = Date.now();
      const q = query.trim();

      // Hybrid search: run a tolerant keyword pass (DB) and the semantic/vector
      // pass (MIVAA → kb_match_docs) in parallel, then merge keyword-first so an
      // exact term match wins. Semantic alone is noisy for short/mashed queries
      // (e.g. "heatpump" buries the manual under a tile-cert cluster ~0.53);
      // keyword alone can't do concept matching. Together they cover both.
      const [keywordResults, semanticResults] = await Promise.all([
        // Tolerant keyword (collapses spaces/punctuation: "heatpump" ⇒ "Heat Pump …")
        (async (): Promise<KBDocument[]> => {
          // kb_keyword_search isn't in the generated types yet — cast the call.
          const { data, error } = await (supabase.rpc as any)('kb_keyword_search', {
            p_workspace_id: workspaceId,
            p_query: q,
            p_limit: 20,
          });
          if (error) {
            console.warn('keyword search failed:', error.message);
            return [];
          }
          return (data as KBDocument[]) || [];
        })(),
        // Semantic via MIVAA — must be 'semantic' (the endpoint only runs the
        // embedding path for that; anything else falls back to ILIKE substring).
        (async (): Promise<KBDocument[]> => {
          try {
            // MIVAA now enforces JWT on /api/kb — send the admin's
            // session token (this is an authenticated admin surface).
            const { data: { session } } = await supabase.auth.getSession();
            const response = await fetch('https://v1api.materialshub.gr/api/kb/search', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
              },
              body: JSON.stringify({
                workspace_id: workspaceId,
                query: q,
                search_type: 'semantic',
                match_threshold: 0.3, // recall-oriented for an admin tool
                limit: 20,
              }),
            });
            if (!response.ok) return [];
            const data = await response.json();
            return (data.results as KBDocument[]) || [];
          } catch (e) {
            console.warn('semantic search failed:', e);
            return [];
          }
        })(),
      ]);

      // Merge: exact keyword hits first, then semantic, deduped by id.
      const byId = new Map<string, KBDocument>();
      keywordResults.forEach((d) => byId.set(d.id, d));
      semanticResults.forEach((d) => { if (!byId.has(d.id)) byId.set(d.id, d); });
      const merged = Array.from(byId.values()).slice(0, 20);

      setResults(merged);
      setSearchTime(Date.now() - startTime);

      if (merged.length === 0) {
        toast({
          title: 'No Results',
          description: 'No documents found matching your query',
        });
      }
    } catch (error) {
      console.error('Search failed:', error);
      toast({
        title: 'Search failed',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setIsSearching(false);
    }
  };



  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Search Documents</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              placeholder="Search for documents..."
              className="flex-1 bg-sidebar"
            />
            <Button onClick={handleSearch} disabled={isSearching}>
              {isSearching ? (
                <>Searching...</>
              ) : (
                <>
                  <Search className="h-4 w-4 mr-2" />
                  Search
                </>
              )}
            </Button>
          </div>

          {searchTime > 0 && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Clock className="h-4 w-4" />
              {`${results.length} ${results.length === 1 ? 'result' : 'results'}`}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Search Results */}
      {results.length > 0 && (
        <Card>
          <ul className="divide-y divide-hairline">
            {results.map((doc) => (
              <li key={doc.id} className="flex items-start justify-between gap-4 px-5 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {onOpen
                      ? <button type="button" onClick={() => onOpen(doc.id)} className="break-words text-left text-base font-medium hover:underline">{doc.title}</button>
                      : <span className="break-words text-base font-medium">{doc.title}</span>}
                    <Badge variant={doc.status === 'published' ? 'success' : 'neutral'}>{humanizeLabel(doc.status)}</Badge>
                  </div>
                  {doc.summary && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{doc.summary}</p>}
                  <p className="mt-1 text-sm text-muted-foreground">
                    {`${doc.view_count} ${doc.view_count === 1 ? 'view' : 'views'} · Created ${formatDate(doc.created_at)}${doc.embedding_status === 'success' ? ' · Ready for agents' : ''}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {doc.status === 'published' && (
                    <Button variant="ghost" size="sm" title="Open public page" aria-label={`Open the public page of ${doc.title}`}
                      onClick={() => window.open(`/knowledge-base?doc=${doc.id}`, '_blank')}><ExternalLink className="h-4 w-4" /></Button>
                  )}
                  {onOpen && <Button variant="ghost" size="sm" title="Edit" aria-label={`Edit ${doc.title}`} onClick={() => onOpen(doc.id)}><Edit className="h-4 w-4" /></Button>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
};

