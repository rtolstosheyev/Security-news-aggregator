export const counters = {
    refreshes: 0,
    refreshFailures: 0,
    feedFailures: 0,
    rankingFallbacks: 0,
    rateLimited: 0,
    aiCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    summaryFailures: 0,
};

export function log(event: string, fields: Record<string, string | number | boolean | null> = {}) {
    console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
}

export function recordUsage(
    task: string,
    start: number,
    usage: { inputTokens?: number | undefined; outputTokens?: number | undefined },
) {
    const inputTokens = usage.inputTokens ?? 0;
    const outputTokens = usage.outputTokens ?? 0;
    counters.aiCalls++;
    counters.inputTokens += inputTokens;
    counters.outputTokens += outputTokens;
    log("ai.completed", { task, inputTokens, outputTokens, durationMs: Date.now() - start });
}
