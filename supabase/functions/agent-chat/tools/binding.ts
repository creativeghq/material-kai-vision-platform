export type OnChunk = ((chunk: any) => void) | undefined;

/** Everything a tool may be built from this turn. */
export interface ToolContext {
  supabase: any;
  userId: string;
  workspaceId: string;
  /** The caller's own session or kai_ key, so a tool acts as the person and never as the service. */
  userJwt: string | undefined;
  agentId: string;
  isAdmin: boolean;
  conversationId: string | undefined;
  onChunk: OnChunk;
  sendProgress: (status: string) => void;
  sharedCatalogue: boolean;
  images: string[];
  toolImages: string[];
  conversationImages: string[];
  conversationMedia: any[];
  pinnedMaterialImages: string[];
  documents: string[];
  generationMode: any;
  /** Today in the person's own timezone. */
  today: string;
  directToolName: string | undefined;
  /** The connected website SEO tools fall back to. */
  defaultWebsite: any;
  /** The platform's own staff on a live session; a kai_ key never counts. */
  isOperatorSession: () => Promise<boolean>;
  /** What the person actually wrote, without attachments or fences. */
  typedText: () => Promise<string>;
  /** Throws when the list is unreachable: a tool advertising no markets is worse than no tool. */
  sourcingMarkets: () => Promise<any>;
}

/**
 * Who a tool is attached for. `seo` is the paid module or a workspace admin; `operator` is the
 * platform's own staff; `operatorSession` also needs their live session, because those read across
 * every workspace.
 */
export type Access = 'everyone' | 'admin' | 'seo' | 'operator' | 'operatorSession';

type Build<M> = (module: M, context: ToolContext) => unknown;

export interface ToolGroup {
  access: Access;
  ids: string[];
  build: (wanted: string[], context: ToolContext) => Promise<unknown[]>;
}

/** One tool file and the tools it makes. The file is loaded only when one of them is wanted. */
export function group<M>(load: () => Promise<M>, access: Access, tools: Record<string, Build<M>>): ToolGroup {
  return {
    access,
    ids: Object.keys(tools),
    build: async (wanted, context) => {
      const module = await load();
      const built = await Promise.all(wanted.map((id) => tools[id](module, context)));
      return built.filter(Boolean);
    },
  };
}
