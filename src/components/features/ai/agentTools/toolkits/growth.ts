import type { ToolkitDefinition } from '../types';

export const GROWTH_TOOLKITS: ToolkitDefinition[] = [
  {
    id: 'flows-toolkit',
    capability: 'workspace.manage',
    name: 'Flows',
    // Module-gated flows-toolkit + per-workspace entitlement enforced inside the tool.
    description: 'Manage workspace automations from chat: list your flows, create a simple trigger → action flow, pause/resume one, or remove it.',
    icon: 'Workflow',
    moduleSlug: 'flows-toolkit',
    tool_ids: ['manage_flows'],
    quick_starts: [
      {
        // "the automations running in this workspace" was a promise this tool cannot keep. It
        // lists the workspace's OWN flows; the platform's built-in automations are the operator's
        // global set, which is invisible here by design. Most workspaces have built none, so the
        // old copy announced success over an empty list and read as a bug.
        label: 'My Flows', description: 'Automations this workspace has built', icon: 'ListChecks',
        prompt: 'List my flows.',
        done: 'I\'ve pulled up the automations this workspace has built.',
        run: { tool: 'manage_flows', fixedArgs: { action: 'list' } },
      },
      {
        // Deliberately NOT a `run:` quick-start. `create` needs a structured
        // `actions: [{action_type, config}]` array and a `trigger_type` drawn from the
        // tenant-safe vocabulary — neither is expressible as free text.
        label: 'Create a Flow', description: 'Trigger → action automation', icon: 'Plus',
        prompt: 'Create a new flow.',
        promptTemplate: 'Create a flow named "{{name}}" that runs when {{trigger}} and then {{what_it_does}}.',
        form: [
          { key: 'name', label: 'Flow Name', kind: 'text', required: true, placeholder: 'Notify me on new quote' },
          { key: 'trigger', label: 'When should it run?', kind: 'text', required: true, placeholder: 'a quote is approved' },
          { key: 'what_it_does', label: 'What should it do?', kind: 'text', required: true, placeholder: 'send me a notification' },
        ],
      },
      {
        // Also not a `run:`. toggle requires `flow_id` (a UUID) — the tool returns
        // "flow_id is required to toggle a flow" for anything else, which is exactly
        // what this quick-start used to send it, every time. Resolving a name to an id
        // needs a list first, so it goes through the agent.
        label: 'Pause a Flow', description: 'Turn an automation off', icon: 'CalendarOff',
        prompt: 'Pause one of my flows.',
        promptTemplate: 'Pause the flow "{{name}}".',
        form: [
          { key: 'name', label: 'Flow Name', kind: 'text', required: true, placeholder: 'Notify me on new quote' },
        ],
      },
    ],
  },
  {
    id: 'social',
    capability: 'marketing.seo',
    name: 'Social',
    description: 'Publish and schedule posts to your connected social accounts, find the best time to post, and pull post / account analytics.',
    icon: 'Share2',
    moduleSlug: 'social-media',
    tool_ids: ['manage_social'],
    quick_starts: [
      {
        label: 'My Accounts', description: 'Connected social accounts', icon: 'Users',
        prompt: 'List my connected social accounts.',
        done: 'I\'ve pulled up your connected social accounts.',
        run: { tool: 'manage_social', fixedArgs: { action: 'list_accounts' } },
      },
      {
        label: 'Write a Post', description: 'Three drafts in your voice, checked against the channel rules', icon: 'Pencil',
        prompt: 'Write a social post for my connected accounts.',
        promptTemplate: 'Write a {{format}} post about: {{topic}}. List my connected accounts first, draft it for the right one, and show every variant with its warnings. Do not publish.',
        form: [
          { key: 'topic', label: 'What Is It About?', kind: 'text', required: true, placeholder: 'The Kifisia bathroom we finished last month' },
          { key: 'format', label: 'Format', kind: 'select', default: 'photo', options: [
            { value: 'photo', label: 'Photo' },
            { value: 'carousel', label: 'Carousel' },
            { value: 'reel', label: 'Reel' },
            { value: 'video', label: 'Video' },
            { value: 'text', label: 'Text Only' },
            { value: 'story', label: 'Story' },
          ] },
        ],
      },
      {
        label: 'Plan My Week', description: 'A week of post angles from your mix, articles and proof', icon: 'CalendarPlus',
        prompt: 'Plan my social posts for next week. Get the planning inputs first, propose the week, and save it only when I agree.',
      },
      {
        label: 'What Is Working', description: 'Each post against your own median, by hook type', icon: 'Gauge',
        prompt: 'What is working on my social accounts?',
        done: 'Here is how each post did against your own usual, and which hook types are pulling their weight.',
        run: { tool: 'manage_social', fixedArgs: { action: 'audit' } },
      },
      {
        label: 'Article to Posts', description: 'Turn a finished article into one draft per account', icon: 'Newspaper',
        prompt: 'Turn one of my articles into social posts.',
        done: 'Here are your recent finished articles. Pick one and I will write a draft for each connected account.',
        run: { tool: 'manage_social', fixedArgs: { action: 'repurpose' } },
      },
      {
        label: 'Publish a Post', description: 'Post now to a connected account', icon: 'Megaphone',
        prompt: 'Publish a social post.',
        done: 'I\'ve published that post.',
        promptTemplate: 'Publish this post: {{content}}',
        // `manage_social` wants `caption`, plus `account_id` OR `platform` to resolve the
        // target. The form collected `content` and nothing else, and because `run` is present
        // ToolkitFormModal takes the DETERMINISTIC branch — promptTemplate is never used, so
        // the LLM never got a chance to remap it. The user typed their post, hit go, and got
        // "caption is required" every single time. This is the only Publish control in the
        // product.
        run: { tool: 'manage_social', fixedArgs: { action: 'publish' }, argMap: { content: 'caption' } },
        form: [
          { key: 'content', label: 'Post Content', kind: 'text', required: true, placeholder: 'Our new range just landed…' },
          { key: 'platform', label: 'Publish to', kind: 'select', required: true, default: 'instagram', options: [
            { value: 'instagram', label: 'Instagram' },
            { value: 'facebook', label: 'Facebook' },
            { value: 'linkedin', label: 'LinkedIn' },
          ] },
        ],
      },
      {
        label: 'Best Time to Post', description: 'When your audience is active', icon: 'CalendarPlus',
        prompt: 'When is the best time to post?',
        done: 'I\'ve worked out when your audience is most active.',
        run: { tool: 'manage_social', fixedArgs: { action: 'best_time' } },
      },
      // The tool has answered both of these since it shipped and the toolkit offered neither, so
      // the only way to reach the analytics this workspace pays Zernio for was to guess the
      // sentence. Both emit chunks AgentHub already titles (social_post_analytics,
      // social_insights), which is what makes a direct `run` render instead of going quiet.
      {
        label: 'Post Analytics', description: 'Engagement on everything you published', icon: 'BarChart3',
        prompt: 'Show me the analytics for my social posts.',
        done: 'I have pulled the engagement figures for your posts.',
        run: { tool: 'manage_social', fixedArgs: { action: 'post_analytics' } },
      },
      {
        label: 'Audience Insights', description: 'Followers and reach per account', icon: 'Users',
        prompt: 'How is my social audience doing?',
        done: 'I have pulled your follower and reach figures.',
        run: { tool: 'manage_social', fixedArgs: { action: 'account_insights' } },
      },
    ],
  },
  {
    id: 'social-research',
    capability: 'marketing.seo',
    name: 'Social Research',
    description: 'See what is already working on TikTok and Instagram before you post: find viral videos for a keyword, break one down into its hook and structure, read what its comments ask for, follow competitors, and A/B test two of your own posts. Runs on your own ScrapeCreators key.',
    icon: 'Radar',
    moduleSlug: 'social-research',
    tool_ids: ['find_viral_posts', 'decode_social_post', 'track_social_creator', 'social_ab_test'],
    quick_starts: [
      {
        label: 'Find Viral Posts', description: 'High-performing public videos for a keyword', icon: 'Flame',
        prompt: 'Find viral TikTok videos about bathroom renovation.',
        done: 'Here are the posts that performed for that keyword.',
        promptTemplate: 'Find viral {{platform}} videos about {{query}}.',
        run: { tool: 'find_viral_posts' },
        autoFields: true,
        form: [
          { key: 'query', label: 'Keyword', kind: 'text', required: true, placeholder: 'bathroom renovation', help: 'On TikTok a leading # searches a hashtag.' },
        ],
      },
      {
        label: 'Decode a Post', description: 'Hook, structure and a reusable template', icon: 'FileSearch',
        prompt: 'Break down this post for me.',
        done: 'I have broken the post down.',
        promptTemplate: 'Break down this post: {{url}}',
        run: { tool: 'decode_social_post', fixedArgs: { analysis: 'hook_breakdown' } },
        autoFields: true,
        form: [
          { key: 'url', label: 'Post Link', kind: 'text', required: true, placeholder: 'https://www.tiktok.com/@creator/video/…' },
        ],
      },
      {
        label: 'Read the Comments', description: 'Questions, complaints and ideas in a post\'s comments', icon: 'Inbox',
        prompt: 'What are people saying in the comments of this post?',
        done: 'I have read the comments and grouped them.',
        promptTemplate: 'What are people saying in the comments of {{url}}?',
        run: { tool: 'decode_social_post', fixedArgs: { analysis: 'comments' } },
        autoFields: true,
        form: [
          { key: 'url', label: 'Post Link', kind: 'text', required: true, placeholder: 'https://www.instagram.com/reel/…' },
        ],
      },
      {
        label: 'Track a Creator', description: 'Follow a competitor and read their recent posts', icon: 'UserPlus',
        prompt: 'Track a creator for me.',
        done: 'I am now tracking that creator and have read their recent posts.',
        promptTemplate: 'Track {{handle}} on {{platform}}.',
        run: { tool: 'track_social_creator', fixedArgs: { action: 'track' } },
        autoFields: true,
        form: [
          { key: 'platform', label: 'Platform', kind: 'select', required: true, options: [
            { value: 'tiktok', label: 'Tiktok' },
            { value: 'instagram', label: 'Instagram' },
          ] },
          { key: 'handle', label: 'Handle or Profile Link', kind: 'text', required: true, placeholder: '@creator' },
        ],
      },
      {
        label: 'Tracked Creators', description: 'The creators you follow', icon: 'Users',
        prompt: 'Which creators am I tracking?',
        done: 'Here are the creators you are tracking.',
        run: { tool: 'track_social_creator', fixedArgs: { action: 'list' } },
      },
      {
        label: 'A/B Tests', description: 'Which variant is ahead', icon: 'BarChart3',
        prompt: 'How are my A/B tests doing?',
        done: 'Here is where your A/B tests stand.',
        run: { tool: 'social_ab_test', fixedArgs: { action: 'results' } },
      },
    ],
  },
  {
    id: 'field-registry',
    capability: 'workspace.manage',
    name: 'Field Registry',
    // No role holds platform.admin, so the cluster gate is workspace.manage; agent-chat binds the tools only for a platform operator.
    description: 'Work the Admin → Field Roles queue: resolve merge conflicts, decide role suggestions from ingestion, and review fields still on their first heuristic role. Every decision is logged and reversible.',
    icon: 'BadgeCheck',
    adminOnly: true,
    tool_ids: ['field_review_queue', 'field_review_apply'],
    quick_starts: [
      {
        label: 'Review the Field Roles', description: 'Work through what is waiting', icon: 'BadgeCheck',
        prompt: 'Work through the Field Roles review queue: decide what the evidence supports and tell me what you left for me.',
        done: 'I\'ve worked through the Field Roles queue.',
      },
      {
        label: 'What is waiting?', description: 'Show the queue without deciding', icon: 'ListChecks',
        prompt: 'Show me what is waiting on Field Roles, without deciding anything yet.',
        done: 'Here is what is waiting on Field Roles.',
      },
    ],
  },
  {
    id: 'ops-desk',
    capability: 'workspace.manage',
    name: 'Agent Ops',
    description: 'Work the Admin → Agent Ops cases: hand what looks broken to Stark, who investigates and fixes what is safe to fix, then to Veritas, who verifies the answer. What needs a person is left on the case. Also reports the weekly self-maintenance of the platform servers and can request a run, and runs the SEO writer benchmark, whose regressions arrive here as cases.',
    icon: 'ShieldCheck',
    adminOnly: true,
    tool_ids: ['ops_cases', 'ask_stark', 'ask_veritas', 'server_maintenance_status', 'request_server_maintenance', 'writer_bench', 'platform_jobs', 'website_quality'],
    quick_starts: [
      {
        label: 'Review Open Cases', description: 'Stark investigates, Veritas verifies', icon: 'ShieldCheck',
        prompt: 'Review the open Agent Ops cases: hand each to Stark, then Veritas, and tell me what is left for me.',
        done: 'I\'ve worked through the open Agent Ops cases.',
      },
      {
        label: 'What Looks Broken?', description: 'List the cases without working them', icon: 'ListChecks',
        prompt: 'List the open Agent Ops cases, worst first, without working them yet.',
        done: 'Here are the open Agent Ops cases.',
      },
      {
        label: 'Writer Benchmark', description: 'Each case against its baseline', icon: 'BadgeCheck',
        prompt: 'Show me the SEO writer benchmark: each case, its baseline and its latest score.',
        done: 'Here is the writer benchmark.',
        run: { tool: 'writer_bench', fixedArgs: { op: 'list' } },
      },
      {
        label: 'Background Jobs', description: 'What ran, what failed, what is next', icon: 'ListChecks',
        prompt: 'Show me the background jobs: what failed, and what runs next.',
        done: 'Here are the background jobs.',
        run: { tool: 'platform_jobs', fixedArgs: { action: 'list' } },
      },
      {
        label: 'Website Quality', description: 'Makers with problems, and what waits for you', icon: 'BadgeCheck',
        prompt: 'How good is the data on our website? Which makers have the most problems, and what waits for me?',
        done: 'Here is the website quality.',
        run: { tool: 'website_quality' },
      },
      {
        label: 'Server Maintenance', description: 'Last weekly run, versions and disk', icon: 'Wrench',
        prompt: 'How did the last weekly server maintenance go? Show versions before and after, disk freed, and anything still open.',
        done: 'Here is the latest server maintenance.',
      },
    ],
  },
  {
    id: 'tech-radar',
    capability: 'workspace.manage',
    name: 'Tech Radar',
    description: 'Review a proposed solution against the platform stack and keep the findings: browse the radar, track a new entry, update a finding.',
    icon: 'Radar',
    adminOnly: true,
    tool_ids: ['review_solution', 'track_tech_radar', 'list_tech_radar', 'update_finding'],
    quick_starts: [
      {
        label: 'Browse the Radar', description: 'Current tracked findings', icon: 'Radar',
        prompt: 'Show me the tech radar.',
        done: 'I\'ve pulled up what\'s currently on the radar.',
        run: { tool: 'list_tech_radar' },
        // Every field is optional, so this is still one click through — but the `ring`
        // filter (adopt / trial / assess / hold) is now reachable instead of living
        // only in the schema.
        autoFields: true,
      },
      {
        label: 'Review a Solution', description: 'Assess it against our stack', icon: 'BadgeCheck',
        prompt: 'Review a solution against our stack.',
        done: 'I\'ve assessed it against our current stack.',
        promptTemplate: 'Review "{{solution}}" against our current stack and tell me if we should adopt it.',
        run: { tool: 'review_solution', argMap: { solution: 'title' } },
        form: [
          { key: 'solution', label: 'Solution / Library', kind: 'text', required: true, placeholder: 'Drizzle ORM' },
          { key: 'current_approach', label: 'How we do it today', kind: 'textarea', placeholder: 'Supabase JS client + hand-written SQL in edge functions' },
          { key: 'constraints', label: 'Constraints to Respect', kind: 'text', placeholder: 'Must run on Deno; no new paid services' },
        ],
      },
      {
        label: 'Track an Entry', description: 'Add something to the radar', icon: 'Plus',
        prompt: 'Track something on the tech radar.',
        done: 'I\'ve added it to the tech radar.',
        promptTemplate: 'Track "{{solution}}" on the tech radar.',
        // `action` is REQUIRED on track_tech_radar — without the fixedArg this call
        // failed zod validation every single time it was clicked.
        run: {
          tool: 'track_tech_radar',
          fixedArgs: { action: 'create' },
          argMap: { solution: 'title' },
          coerce: { review_interval_hours: 'number' },
        },
        form: [
          { key: 'solution', label: 'Solution / Library', kind: 'text', required: true, placeholder: 'Drizzle ORM' },
          { key: 'component', label: 'Area it affects', kind: 'text', placeholder: 'ocr, image-embeddings' },
          { key: 'review_interval_hours', label: 'Review Cadence (Hours)', kind: 'number', default: '168', help: '24 = daily, 168 = weekly, 720 = monthly' },
        ],
      },
    ],
  },
];
