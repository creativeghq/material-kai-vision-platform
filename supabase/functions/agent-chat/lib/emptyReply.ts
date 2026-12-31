/**
 * What to say when the model stopped with neither text nor a usable tool call. An empty string
 * ends the turn as a clean success, so the reason is named here, where it is still visible.
 */
export function explainEmptyReply(response: any, iteration: number, outputTokens: number, toolRuns: number): string {
  const stopReason = response.response_metadata?.stop_reason ?? response.additional_kwargs?.stop_reason ?? null;
  // A tool call the model DID emit but that arrived unparseable — truncation mid-JSON
  // puts it here rather than in `tool_calls`, so without reading this the attempted
  // action is silently discarded and the turn looks like the model said nothing.
  const invalid = Array.isArray(response.invalid_tool_calls) ? response.invalid_tool_calls : [];
  console.warn('[agent-chat] model returned neither text nor a usable tool call', JSON.stringify({
    iteration, stopReason, invalidToolCalls: invalid.length, outputTokens,
    toolResults: toolRuns,
    attempted: invalid.map((c: any) => c?.name).filter(Boolean),
  }));
  // Whether anything RAN is a different fact from why the model went quiet, and it is the
  // one that decides whether retrying is safe. This branch sits after any number of tool
  // iterations, so a flat "nothing was changed" would invite a retry straight into a
  // duplicate of a write that had already committed.
  const didWhat = toolRuns > 0
    ? 'The steps above already ran, so check them before asking me to repeat this.'
    : 'Nothing was changed.';
  if (invalid.length > 0) {
    const named = invalid.map((c: any) => c?.name).filter(Boolean).join(', ');
    return `I started ${named ? `the ${named} step` : 'an action'} and the instruction came back `
      + `incomplete, so I stopped rather than run it half-formed. ${didWhat} `
      + 'Ask me again and I will take it in smaller steps.';
  } else if (stopReason === 'max_tokens') {
    return `I hit this turn's output limit before writing anything back. ${didWhat} `
      + 'Narrow the request and I will pick it up from there.';
  } else if (stopReason === 'refusal') {
    return `I stopped on this one and cannot act on it as asked. ${didWhat}`;
  } else {
    return `I stopped without writing a reply and nothing here says why. ${didWhat} `
      + `Send that again${stopReason ? ` (the turn ended on "${stopReason}")` : ''}, and `
      + 'if it happens twice tell the operator — the turn is logged.';
  }
}
