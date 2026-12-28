
import { chromium } from "playwright";
import LLMScraper from "llm-scraper";
import { groq } from "@ai-sdk/groq";
import { CONFIG } from "./../configs/configProvider.ts";
import { type News } from "../dao/db";
import { formatSummary, summarySchema } from "./summaryFormat";

export async function enrichNewsWithSummaries(newsItems: News[]): Promise<News[]> {
    const browser = await chromium.launch({ headless: true, channel: process.env.CHROMIUM_CHANNEL });
    const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/113.0.0.0 Safari/537.36',
        viewport: { width: 1280, height: 720 },
        locale: 'en-US',
    });

    const llm = groq(CONFIG.ai_model);
    const scraper = new LLMScraper(llm);

    const enrichedNews: News[] = [];

    for (const item of newsItems) {
        if (item.summary) {
            enrichedNews.push(item);
            continue;
        }
        try {
            const page = await context.newPage();
            await page.goto(item.url, { waitUntil: "domcontentloaded" });
            await page.waitForTimeout(CONFIG.request_rate_mseconds);
            const summarize = () => scraper.run(page, summarySchema, {
                format: "text",
                maxTokens: 384,
                prompt: `Summarize only the main article for quick security triage. Use plain English.
Write one short phrase per field, at most 14 words and 140 characters each.
Lead with the affected product or organization. Keep relevant CVE IDs and fixed versions.
Distinguish possible impact from confirmed incidents. Never invent details or generic advice.
Use empty strings for missing facts. If no article is accessible, leave all fields empty.
Do not include labels, bullets or repeated information.`,
            });

            const { data } = await summarize().catch(async error => {
                const cause = error?.lastError ?? error;
                if (cause?.statusCode !== 429) throw error;
                const seconds = Number(cause.responseHeaders?.["retry-after"]);
                if (seconds > 90) throw error;
                await Bun.sleep((seconds > 0 ? Math.ceil(seconds) + 1 : 60) * 1000);
                return summarize();
            });
            enrichedNews.push({
                ...item,
                summary: formatSummary(data),
            });

            await page.close();
        } catch (err) {
            console.warn("Summary unavailable for", item.id);
            enrichedNews.push(item);
        }
    }

    await browser.close();
    return enrichedNews;
}
