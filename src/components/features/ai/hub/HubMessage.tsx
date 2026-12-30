import React from 'react';
import { User, ThumbsUp, ThumbsDown, Coins } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { cn } from '@/lib/utils';
import { MarkdownRenderer } from '@/components/features/ai/MarkdownRenderer';
import { RunChip } from '@/components/features/ai/runs/RunCanvas';
import { SearchSpecCard } from '@/components/features/ai/SearchSpecCard';
import { UserAvatar } from '@/components/core/ui/UserAvatar';
import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import { formatTime } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import type { Message } from '@/components/features/ai/hub/hubTypes';
import { normalizeContent } from '@/components/features/ai/hub/hubShared';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';
import { renderTurnCards, bubbleRepeatsTheCard, renderFollowUps } from '@/components/features/ai/hub/HubTurnCards';
import { renderWorkflowTracker } from '@/components/features/ai/hub/HubWorkflow';

/** One turn: the bubble, its cards, and the run it started. */
export const HubMessage: React.FC<{ h: Hub; message: Message }> = ({ h, message }) => {
  const {
    activeCanvasId, setTopUpRequest, setGeminiModalImage, userId, workflows, messageRatings,
    ratingAsk, setRatingAsk, ratingReason, setRatingReason, handleMessageRating, saveRatingReason,
    runsByUserMessage, liveRun, focusCanvas, agentForMessage, wasRoutedMessage, isLiveWorkflow,
  } = h;
  return (
    <>
      {/*
        * A bubble that would only repeat the card under it is not drawn.
        * Three payloads carry no prose of their own — a pending question, an approval
        * gate and a plain result — their `content` IS the string the card takes its
        * title from, so the turn said "Delete 12 contacts?" twice, once as prose and
        * once as the thing you press.
        */}
      {!bubbleRepeatsTheCard(h, message) && (
      <div
        className={`flex gap-3 ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
      >
        {message.role === 'assistant' && (() => {
          const ma = agentForMessage(message);
          return <AgentAvatar agentId={ma?.id} className={cn('w-8 h-8', ma?.color)} />;
        })()}
        <div
          className={cn(
            // One width for every message: the artifact is its own card below the
            // bubble now, so a bubble only ever holds prose.
            'min-w-0 max-w-[88%] overflow-x-auto rounded-2xl p-3.5 sm:max-w-[75%] sm:p-5',
            message.role === 'user'
              ? 'msg-user text-white shadow-sm'
              : 'msg-assistant text-white shadow-sm',
          )}
        >
          {wasRoutedMessage(message) && (
            // Says the handoff happened, in words. The avatar alone is easy to miss, and
            // "why is this answer different" was unanswerable from the thread.
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-white/55">
              <span className="text-white/80">{agentForMessage(message)?.name}</span>
              <span>· routed by JARVIS</span>
            </div>
          )}
          {message.materialData ? (
            <div className="space-y-4">
              {/* Explainable search spec — how KAI interpreted the query. When there
                  are products it rides with them inside the artifact
                  (`renderCanvasArtifact`), so the inline copy would be a duplicate;
                  with no products there is no artifact to carry it and this is the
                  only place it can appear. */}
              {message.searchSpec && (message.materialData?.products?.length ?? 0) === 0 && (
                <SearchSpecCard spec={message.searchSpec} query={message.searchSpec.query || ''} />
              )}
              <MarkdownRenderer content={normalizeContent(message.content)} className="text-sm" />
            </div>
          ) : message.geminiImageData ? (
            <div className="space-y-3">
              <MarkdownRenderer content={normalizeContent(message.content).replace(/!\[.*?\]\(https?:\/\/[^)]+\)/g, '').trim()} className="text-sm" />
            </div>
          ) : (
            <div className="space-y-2">
              {/* Credit exhaustion error — prompt user to top up */}
              {message.insufficientCredits ? (
                <div className="flex flex-col gap-3">
                  {/* Light/dark PAIRS on every shade. This card was written in
                      dark-only amber — `text-amber-300` on the light themes' cream
                      measures 1.23:1, i.e. invisible (design system → raw palette
                      shades are a pair, never one set of classes). */}
                  <div className="flex items-start gap-3 rounded-sm border border-[hsl(var(--warning)/0.3)] bg-[hsl(var(--warning-bg))] p-3">
                    <Coins className="mt-0.5 h-4 w-4 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="mb-0.5 text-sm font-semibold text-amber-900 dark:text-amber-200">Out of credits</p>
                      <p className="text-xs text-amber-800 dark:text-amber-300/90">
                        {message.creditBalance != null
                          ? <>You have {formatNumber(message.creditBalance)} credits left, which is not enough for this turn.</>
                          : <>This needs more credits than your balance has.</>}
                        {' '}Top up and send it again — nothing was charged.
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    className="self-start"
                    onClick={() => setTopUpRequest({
                      action: 'run this',
                      balance: message.creditBalance ?? null,
                    })}
                  >
                    <Coins className="mr-1 h-4 w-4" /> Top up
                  </Button>
                </div>
              ) : message.role === 'assistant' ? (
                <MarkdownRenderer content={normalizeContent(message.content)} className="text-sm" />
              ) : (
                <p className="text-sm whitespace-pre-wrap text-white">{normalizeContent(message.content)}</p>
              )}

              {/* Uploaded images on user messages */}
              {message.role === 'user' && message.images && message.images.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {message.images.map((img, idx) => (
                    // A stored photo opens in the same editor a generated image does, so its
                    // floor and walls can be found and replaced without generating first. A
                    // data: URL (upload still running, or failed) is a picture and nothing more.
                    img.startsWith('data:') ? (
                      <img
                        key={img}
                        src={img}
                        alt={`Uploaded image ${idx + 1}`}
                        className="h-24 w-24 object-cover rounded-lg border border-white/20 shadow"
                      />
                    ) : (
                      <button
                        key={img}
                        type="button"
                        onClick={() => setGeminiModalImage({ url: img, kind: 'uploaded' })}
                        title="Open in the editor: find or replace materials in this photo"
                        className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <img
                          src={img}
                          alt={`Uploaded image ${idx + 1}`}
                          className="h-24 w-24 object-cover rounded-lg border border-white/20 shadow"
                        />
                      </button>
                    )
                  ))}
                </div>
              )}

            </div>
          )}
          {renderTurnCards(h, message)}
          {message.role === 'assistant' && renderFollowUps(h, message)}
          <div className="flex items-center justify-between mt-2">
            <p className="text-xs text-white/60">
              {formatTime(message.timestamp)}
            </p>
            {/* Rating buttons for assistant messages */}
            {message.role === 'assistant' && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => handleMessageRating(message.id, 'up')}
                  className={`p-1 rounded-md transition-all ${
                    messageRatings[message.id] === 'up'
                      ? 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400'
                      : 'text-white/60 hover:text-green-300 hover:bg-white/10'
                  }`}
                  title="Helpful response"
                >
                  <ThumbsUp className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => handleMessageRating(message.id, 'down')}
                  className={`p-1 rounded-md transition-all ${
                    messageRatings[message.id] === 'down'
                      ? 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'
                      : 'text-white/60 hover:text-red-300 hover:bg-white/10'
                  }`}
                  title="Not helpful"
                >
                  <ThumbsDown className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
          {ratingAsk?.messageId === message.id && (
            <form
              className="mt-2 flex items-center gap-2"
              onSubmit={(e) => { e.preventDefault(); void saveRatingReason(); }}
            >
              <input
                autoFocus
                value={ratingReason}
                onChange={(e) => setRatingReason(e.target.value)}
                maxLength={300}
                aria-label="What was wrong with this reply (optional)"
                placeholder="What was wrong?"
                className="h-8 min-w-0 flex-1 rounded-sm border border-hairline bg-background px-2 text-xs text-foreground"
              />
              <Button type="submit" size="sm" variant="secondary" disabled={!ratingReason.trim()}>Send</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setRatingAsk(null)}>Skip</Button>
            </form>
          )}
        </div>
        {message.role === 'user' && (
          <UserAvatar
            userId={userId}
            className="w-8 h-8 flex-shrink-0"
            fallbackClassName="bg-accent text-foreground"
            fallback={<User className="h-4 w-4 text-foreground" />}
          />
        )}
      </div>
      )}
      {bubbleRepeatsTheCard(h, message) && renderTurnCards(h, message) && (
        <div className="flex justify-start gap-3">
          {(() => {
            const ma = agentForMessage(message);
            return <AgentAvatar agentId={ma?.id} className={cn('w-8 h-8', ma?.color)} />;
          })()}
          <div className="min-w-0 flex-1 [&>div]:mt-0">{renderTurnCards(h, message)}</div>
        </div>
      )}
      {/* The turn's run, under the user message that started it — live or finished.
          A finished run with no steps draws nothing: that turn answered in words. */}
      {(() => {
        const run = runsByUserMessage.get(message.id);
        if (!run) return null;
        const wf = workflows[run.run_id];
        if (wf && isLiveWorkflow(wf)) {
          if (activeCanvasId === `run:${wf.run_id}`) return null;
          return <div className="pl-11">{renderWorkflowTracker(h, wf)}</div>;
        }
        if (run.status !== 'running' && run.step_order.length === 0) return null;
        if (run === liveRun) return null;
        return (
          <div className="flex justify-start pl-11">
            <div className="w-full max-w-md">
              <RunChip
                run={run}
                active={activeCanvasId === `run:${run.run_id}`}
                onOpen={() => focusCanvas(`run:${run.run_id}`)}
              />
            </div>
          </div>
        );
      })()}
    </>
  );
};
