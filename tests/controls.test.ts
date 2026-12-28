import { test, expect } from "bun:test";
import { chromium } from "playwright";
import { NewsComponent } from "../src/resources/components/News";

test("filter, rank, summarize and reset preserve the intended rows", async () => {
    const browser = await chromium.launch({ channel: process.env.CHROMIUM_CHANNEL });
    try {
        const page = await browser.newPage();
        const news = Array.from({ length: 7 }, (_, index) => ({
            id: String(index), title: "Article " + index, keywords: [],
            url: "https://example.org/" + index, published: new Date(),
            summary: index === 4 ? "Already summarized" : undefined,
        }));
        const template = await Bun.file("src/resources/index.html").text();
        const html = template.replace("<!--entry-->", NewsComponent({ news }, false).join(""));
        const ranked = ["6", "4", "1", "3", "0"];
        const requested: string[] = [];
        let rankings = 0;
        await page.route("**/*", route => {
            const url = new URL(route.request().url());
            if (url.hostname !== "feed.test") return route.abort();
            switch (url.pathname) {
                case "/": return route.fulfill({ contentType: "text/html", body: html });
                case "/script.js": return route.fulfill({ path: "src/resources/script.js" });
                case "/api/top":
                    rankings++;
                    return route.fulfill({ json: ranked });
                case "/api/summary":
                    requested.push(url.searchParams.get("id")!);
                    return route.fulfill({ json: "New summary" });
                default: return route.abort();
            }
        });
        await page.goto("http://feed.test/");
        const rows = () => page.locator("tbody tr").evaluateAll(nodes =>
            nodes.map(node => node.getAttribute("data-id")));
        expect(await page.innerText("#status")).toContain("Summaries ready: 1/7");
        expect(await page.locator("tbody tr").first().locator("td").nth(2).getAttribute("data-status")).toBe("Not generated yet");
        expect(await page.isDisabled("#resetFilter")).toBe(true);
        await page.fill("#newsCount", "2");
        await page.click("#applyFilter");
        expect(await rows()).toEqual(["0", "1"]);
        expect(rankings).toBe(0);
        await page.click("#topNews");
        await page.getByText(/AI ranking/).waitFor();
        expect(await rows()).toEqual(ranked);
        expect(requested).toEqual([]);
        await page.click("#getSummary");
        await page.getByText("Summaries ready.").waitFor();
        expect(requested).toEqual(["6", "1", "3", "0"]);
        expect(await rows()).toEqual(ranked);
        expect(rankings).toBe(1);
        await page.click("#resetFilter");
        expect(await rows()).toEqual(news.map(article => article.id));
        expect(await page.isDisabled("#resetFilter")).toBe(true);
    } finally {
        await browser.close();
    }
}, 15000);
