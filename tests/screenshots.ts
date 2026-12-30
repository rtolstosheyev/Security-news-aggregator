import { chromium } from "playwright";
import { createHandler } from "../src/http";
import { SummaryQueue } from "../src/workers/summaryMaker";
import { newsFactory } from "../src/dao/db";
const items: [string, string, string, string, string?, string?][] = [
    [
        "Orchid VPN fixes a sign-in bypass",
        "advisories",
        "Authentication,Patch",
        "Orchid VPN accepts expired session tokens.",
        "Stolen tokens could still grant network access.",
        "Update Orchid VPN to version 2.4.1.",
    ],
    [
        "Cedar Mail warns of delays caused by large attachments",
        "research",
        "Email,Availability",
        "Large attachments exhaust scanner memory.",
        "Mail delivery may slow during heavy traffic.",
    ],
    [
        "Birch Desktop fixes unsafe plugin loading",
        "updates",
        "Endpoint,Permissions",
        "Birch Desktop loads plugins from a writable folder.",
        "A local user could gain elevated privileges.",
        "Install the signed client update.",
    ],
    [
        "Willow adds phishing-resistant sign-in for administrators",
        "identity",
        "Identity,Passkeys",
        "Administrator accounts now support passkeys.",
    ],
    [
        "Maple Storage closes a gap in shared folder permissions",
        "advisories",
        "Cloud,Access control",
        "Expired invitations could grant access.",
    ],
    [
        "Alder rotates development signing keys",
        "research",
        "Supply chain",
        "An internal signing key was exposed.",
    ],
];
const news = items.map(([title, host, words, issue, impact, action], i) =>
    newsFactory({
        title,
        url: `https://${host}.example.org/${i}`,
        keywords: words.split(","),
        published: new Date(Date.UTC(2026, 11, 27 - i, 12)),
        summary: [`• Issue — ${issue}`, impact && `• Impact — ${impact}`, action && `• Action — ${action}`]
            .filter(Boolean)
            .join("\n"),
    }),
);
const summaries = new SummaryQueue(async () => undefined);
summaries.load(news);
const handler = await createHandler({
    read: async () => news,
    rank: async () => [],
    summaries,
    state: { refreshing: false, lastPublishedAt: null, outcome: "cached" },
});
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: handler });
const browser = await chromium.launch({
    ...(process.env.CHROMIUM_CHANNEL ? { channel: process.env.CHROMIUM_CHANNEL } : {}),
});
try {
    const page = await browser.newPage({
        viewport: { width: 1240, height: 960 },
        colorScheme: "light",
        deviceScaleFactor: 2,
    });
    page.on("pageerror", console.error);
    await page.goto(server.url.href);
    await page.click("#toggleSummaries");
    await page.screenshot({ path: "docs/screenshots/latest-feed.png" });
    await page.click("#toggleSummaries");
    await page.fill("#newsCount", "2");
    await page.click("#applyFilter");
    await page.screenshot({
        path: "docs/screenshots/article-summaries.png",
        clip: {
            x: 0,
            y: 0,
            width: 1240,
            height: Math.ceil(
                await page.locator("#feed").evaluate((node) => node.getBoundingClientRect().bottom + 24),
            ),
        },
    });
    const mobile = await browser.newPage({
        viewport: { width: 390, height: 1020 },
        deviceScaleFactor: 2,
        colorScheme: "dark",
    });
    await mobile.goto(server.url.href);
    await mobile.fill("#newsCount", "2");
    await mobile.click("#applyFilter");
    await mobile.screenshot({ path: "docs/screenshots/mobile-dark.png", animations: "disabled" });
} finally {
    await browser.close();
    server.stop();
}
