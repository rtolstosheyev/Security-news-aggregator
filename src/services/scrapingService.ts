import { quota } from "./quota";
import { publicText } from "./publicWeb";
import { recordUsage } from "../telemetry";

import { chromium } from "playwright";
import { generateText } from "ai";
import { groq } from "@ai-sdk/groq";
import { CONFIG } from "./../configs/configProvider.ts";
import type { News } from "../dao/db";
import { supportedSummary, summaryOptions } from "./summaryFormat";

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
                document.querySelector<HTMLElement>("article, main, [itemprop=articleBody]") || document.body;
            // biome-ignore lint/performance/useDomNodeTextContent: exclude hidden text and script contents.
            return container.innerText.trim().slice(0, 12000);
        });
    } finally {
        await browser.close();
    }
}

export async function summarizeArticle(item: News) {
    if (item.summary) return item.summary;
    await Bun.sleep(CONFIG.request_rate_mseconds);
    const article = await articleText(item.url);
    if (!article) return undefined;
    const start = Date.now();
    const summarize = () =>
        generateText({
            model: groq(CONFIG.ai_model),
            ...summaryOptions(article),
            maxRetries: 0,
            abortSignal: AbortSignal.timeout(45000),
        });
    const { output, usage } = await quota.run(summarize, true);
    recordUsage("summary", start, usage);
    return supportedSummary(output, article);
}
