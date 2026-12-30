import React from 'react';
import { Sparkles } from 'lucide-react';
import { ARTIFACT_PLACEHOLDER, INLINE_RESULT_TYPES } from '@/components/features/ai/agentTurnShape';
import { ArtifactCard } from '@/components/features/ai/CanvasPanel';
import { TOOLKITS } from '@/components/features/ai/agentToolsCatalog';
import type { Message } from '@/components/features/ai/hub/hubTypes';
import { normalizeContent } from '@/components/features/ai/hub/hubShared';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';
import { renderCanvasArtifact } from '@/components/features/ai/hub/HubArtifact';

/** The artifact's line in the chat — derived, never typed out. */
/** True when the message bubble would say exactly what the card under it already says. */
export const bubbleRepeatsTheCard = (h: Hub, message: Message): boolean => {
  const {
    getCanvasArtifact,
  } = h;
  const artifact = getCanvasArtifact(message);
  if (!artifact) return false;
  const prose = normalizeContent(message.content).trim();
  return prose === '' || prose === artifact.title.trim() || ARTIFACT_PLACEHOLDER.test(prose);
};

export const renderArtifactCard = (h: Hub, message: Message): React.ReactNode => {
  const {
    activeCanvasId, getCanvasArtifact, handleCloseArtifact, handleDeleteArtifact, focusCanvas,
  } = h;
  const artifact = getCanvasArtifact(message);
  if (!artifact) return null;
  return (
    <ArtifactCard
      artifact={artifact}
      active={activeCanvasId === artifact.id}
      onOpen={() => focusCanvas(artifact.id)}
      onCloseArtifact={handleCloseArtifact}
      onDeleteArtifact={handleDeleteArtifact}
    />
  );
};

export const renderTurnCards = (h: Hub, reply: Message): React.ReactNode => {
  const {
    getCanvasArtifact, visibleMessages, turnLayout, liveRun, focusCanvas,
  } = h;
  if (reply.role !== 'assistant') return null;
  const cards = [reply, ...(turnLayout.attached.get(reply.id) ?? [])].filter((m) => getCanvasArtifact(m));
  if (cards.length === 0) return null;
  const inline = cards.filter((m) => INLINE_RESULT_TYPES.has(m.agentResultData?.resultType ?? ''));
  // Data the answer was written from is not a second answer: links under the words, nothing while working.
  const answered = !bubbleRepeatsTheCard(h, reply);
  const working = !!liveRun && !visibleMessages.slice(visibleMessages.indexOf(reply)).some((m) => m.role === 'user');
  const isData = (m: Message) => ['seo', 'result'].includes(getCanvasArtifact(m)?.kind ?? '');
  const sources = cards.filter((m) => !inline.includes(m) && isData(m) && (answered || working));
  const rows = cards.filter((m) => !inline.includes(m) && !sources.includes(m));
  if (inline.length + rows.length === 0 && !answered) return null;
  return (
    <div className="mt-3 flex flex-col items-start gap-3">
      {inline.map((message) => <div key={message.id} className="w-full">{renderCanvasArtifact(h, message)}</div>)}
      {rows.length > 0 && (
        <div className="flex w-full max-w-full snap-x gap-2 overflow-x-auto">
          {rows.map((message) => <React.Fragment key={message.id}>{renderArtifactCard(h, message)}</React.Fragment>)}
        </div>
      )}
      {answered && sources.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Full data:{' '}
          {sources.map((m, i) => (
            <React.Fragment key={m.id}>
              {i > 0 && ', '}
              <button
                type="button"
                onClick={() => focusCanvas(m.id)}
                className="underline decoration-hairline underline-offset-2 hover:text-foreground"
              >
                {getCanvasArtifact(m)?.title}
              </button>
            </React.Fragment>
          ))}
        </p>
      )}
    </div>
  );
};

/** "…and now?" — the next steps offered under the reply to a deterministic run. */
export const renderFollowUps = (h: Hub, message: Message): React.ReactNode => {
  const {
    setInput, handleQuickStart, queueSend,
  } = h;
  const chipRow = (children: React.ReactNode) => (
    <div className="mt-3 border-t border-white/10 pt-3">
      <p className="mb-1.5 text-xs text-white/60">Want me to do any of these next?</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
  const chipClass =
    'inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 ' +
    'text-xs text-white/90 transition-colors hover:bg-white/15';

  // Written for THIS turn — specific enough to name the thing ("Remind Maria about
  // Thursday"), so they lead. Clicking sends the sentence the model wrote, exactly as
  // if the user had typed it.
  if (message.nextSteps?.length) {
    return chipRow(message.nextSteps.map((step, i) => (
      <button
        key={`${step.label}-${i}`}
        type="button"
        title={step.prompt}
        onClick={() => {
          setInput(step.prompt);
          queueSend();
        }}
        className={chipClass}
      >
        <Sparkles className="h-3 w-3 text-primary" />
        {step.label}
      </button>
    )));
  }

  // Fallback: the toolkit's other quick-starts. Reached when the suggestion call had
  // nothing to add, timed out, or its prompt row is missing — a generic offer beats a
  // dead stop, and it keeps a direct run useful while the model path is unavailable.
  if (!message.followUps) return null;
  const tk = TOOLKITS.find((t) => t.id === message.followUps!.toolkitId);
  const next = (tk?.quick_starts ?? [])
    .filter((q) => q.label !== message.followUps!.ranLabel)
    .slice(0, 3);
  if (!tk || next.length === 0) return null;
  return chipRow(next.map((qs) => (
    <button
      key={qs.label}
      type="button"
      title={qs.description}
      onClick={() => handleQuickStart(qs, tk)}
      className={chipClass}
    >
      <Sparkles className="h-3 w-3 text-primary" />
      {qs.label}
    </button>
  )));
};
