import { test, expect } from "bun:test";
import { browserScript } from "../src/client";
import { chromium } from "playwright";
import { NewsComponent } from "../src/resources/components/News";

test("filter, rank, summarize and reset preserve the intended rows", async () => {
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_CHANNEL ? { channel: process.env.CHROMIUM_CHANNEL } : {}),
    });
    try {
        const page = await browser.newPage();
        const news = Array.from({ length: 7 }, (_, index) => ({
            id: String(index),
            title: `Article ${index}`,
            keywords: [],
            url: `https://example.org/${index}`,
            published: new Date(),
            summary: index === 4 ? "Already summarized" : undefined,
        }));
        const template = await Bun.file("src/resources/index.html").text();
        const html = template.replace("<!--entry-->", NewsComponent({ news }, false).join(""));
        const ranked = ["6", "4", "1", "3", "0"];
        const requested: string[] = [];
        let rankings = 0;
        await page.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            if (url.hostname !== "feed.test") return route.abort();
            switch (url.pathname) {
                case "/":
                    return route.fulfill({ contentType: "text/html", body: html });
                case "/script.js":
                    return route.fulfill({ body: await browserScript(), contentType: "text/javascript" });
                case "/bootstrap.min.css":
                    return route.fulfill({ path: "node_modules/bootstrap/dist/css/bootstrap.min.css" });
                case "/write-excel-file.min.js":
                    return route.fulfill({
                        path: "node_modules/write-excel-file/bundle/write-excel-file.min.js",
                    });
                case "/api/top":
                    rankings++;
                    return route.fulfill({ json: ranked });
                case "/api/summaries":
                    if (route.request().method() === "POST")
                        requested.push(...route.request().postDataJSON());
                    return route.fulfill({
                        json: Object.fromEntries(
                            news.map(({ id }) => [
                                id,
                                id === "6" && !requested.includes(id)
                                    ? { status: "failed" }
                                    : { status: "ready", summary: `Summary ${id}` },
                            ]),
                        ),
                    });
                default:
                    return route.abort();
            }
        });
        await page.goto("http://feed.test/");
        const rows = () =>
            page
                .locator("tbody tr")
                .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-id")));
        await page.locator("#retrySummaries").waitFor();
        expect(await page.innerText("#summaryProgress")).toContain("Summaries ready: 6/7");
        await page.click("#toggleSummaries");
        expect(await page.locator("tbody td:nth-child(3):visible").count()).toBe(0);
        await page.click("#toggleSummaries");
        expect(await page.locator("tbody td:nth-child(3):visible").count()).toBe(7);
        expect(await page.isDisabled("#resetFilter")).toBe(true);
        await page.fill("#newsCount", "2");
        await page.click("#applyFilter");
        expect(await rows()).toEqual(["0", "1"]);
        expect(rankings).toBe(0);
        await page.click("#topNews");
        await page.getByText(/AI ranking/).waitFor();
        expect(await rows()).toEqual(ranked);
        expect(requested).toEqual([]);
        await page.click("#retrySummaries");
        await page.locator("#retrySummaries").waitFor({ state: "hidden" });
        expect(requested).toEqual(["6"]);
        expect(await rows()).toEqual(ranked);
        expect(rankings).toBe(1);
        const download = page.waitForEvent("download", { timeout: 5000 });
        await page.click("#exportExcel");
        const workbook = await download;
        expect(workbook.suggestedFilename()).toBe("Security_News.xlsx");
        expect(await workbook.failure()).toBeNull();
        expect((await Bun.file(await workbook.path()).bytes()).slice(0, 2)).toEqual(new Uint8Array([80, 75]));
        await page.click("#resetFilter");
        expect(await rows()).toEqual(news.map((article) => article.id));
        expect(await page.isDisabled("#resetFilter")).toBe(true);
    } finally {
        await browser.close();
    }
}, 15000);
