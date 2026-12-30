import { quota } from "./quota";
import { publicText, RemoteResponseError } from "./publicWeb";
import { recoverSummary, SummaryError } from "./summaryError";
import { log, recordUsage } from "../telemetry";

import { chromium } from "playwright";
import { generateText } from "ai";

import { CONFIG, ENV, provider } from "./../configs/configProvider.ts";
import type { News } from "../dao/db";
import { supportedSummary, summaryRequest } from "./summaryFormat";

async function articleText(url: string) {
    const html = await publicText(url);
    const browser = await chromium.launch({
        headless: true,
        ...(process.env.CHROMIUM_CHANNEL ? { channel: process.env.CHROMIUM_CHANNEL } : {}),
    });
    try {
        const page = await browser.newPage({
            javaScriptEnabled: false,
            serviceWorkers: "block",
            offline: true,
        });
        await page.route("**/*", (route) => route.abort());
        await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 10000 });
        return await page.evaluate(() => {
            const container =
                document.querySelector<HTMLElement>(
                    "[itemprop=articleBody],.articlebody,.post-body,.entry-content",
                ) ??
                document.querySelector<HTMLElement>("article") ??
                document.querySelector<HTMLElement>("main") ??
                document.body;
            for (const node of container.querySelectorAll(
                "nav,footer,aside,script,style,noscript,form,[hidden]",
            ))
                node.remove();
            // biome-ignore lint/performance/useDomNodeTextContent: exclude hidden text and script contents.
            return container.innerText.trim().slice(0, 12000);
        });
    } finally {
        await browser.close();
    }
}

async function source(item: News) {
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const article = await articleText(item.url);
            if (article.trim().length >= 60) return article;
            break;
        } catch (error) {
            const status = error instanceof RemoteResponseError ? error.status : 0;
            log("summary.download_failed", { id: item.id, status });
            if (
                attempt ||
                !(
                    status >= 500 ||
                    status === 408 ||
                    (error instanceof Error && error.name === "TimeoutError")
                )
            )
                break;
            await Bun.sleep(1000);
        }
    }
    if (item.feedDescription) {
        log("summary.rss", { id: item.id });
        return item.feedDescription;
    }
    throw new SummaryError("source");
}

export async function summarizeArticle(item: News) {
    if (item.summary) return item.summary;
    if (!provider && item.feedDescription) {
        const excerpt = summaryRequest(item.feedDescription).excerpt(item.title);
        if (excerpt) return excerpt;
    }
    await Bun.sleep(CONFIG.request_rate_mseconds);
    const article = await source(item);
    const { options, resolve, excerpt } = summaryRequest(article);
    if (!options.prompt) throw new SummaryError("source");
    const selectedProvider = provider;
    if (!selectedProvider) {
        const sentence = excerpt(item.title);
        if (!sentence) throw new SummaryError("source");
        return sentence;
    }
    const start = Date.now();
    const generate = async (model: string) => {
        try {
            const result = await quota.run(
                () =>
                    generateText({
                        model: selectedProvider(model),
                        ...options,
                        maxRetries: 0,
                        abortSignal: AbortSignal.timeout(ENV.AI_TIMEOUT_MS),
                    }),
                true,
            );
            recordUsage("summary", start, result.usage);
            return supportedSummary(resolve(result.output), article);
        } catch (error) {
            const failure = error as { statusCode?: number; name?: string };
            if (quota.remaining() || failure?.statusCode === 429) throw new SummaryError("quota");
            if (failure?.name === "AI_NoObjectGeneratedError" || failure?.name === "ZodError")
                return undefined;
            throw error;
        }
    };
    try {
        return await recoverSummary(
            CONFIG.ai_model,
            ENV.AI_SUMMARY_FALLBACK_MODEL ??
                (ENV.AI_PROVIDER === "groq" ? ENV.GROQ_SUMMARY_FALLBACK_MODEL : undefined),
            generate,
        );
    } catch (error) {
        if (error instanceof SummaryError && error.reason === "validation") {
            const sentence = excerpt(item.title);
            if (sentence) {
                log("summary.excerpt", { id: item.id });
                return sentence;
            }
        }
        throw error;
    }
}
