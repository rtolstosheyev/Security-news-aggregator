import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "bun:test";
import { browserScript } from "../src/client";
import { chromium } from "playwright";
import { NewsComponent } from "../src/resources/components/News";

test("filter, rank, summarize and reset preserve the intended rows", async () => {
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_CHANNEL ? { channel: process.env.CHROMIUM_CHANNEL } : {}),
    });
    try {
        const context = await browser.newContext({ colorScheme: "light" });
        const page = await context.newPage();
        const example = "• Issue — Unsafe <markup>\n• Impact — Access lost\n• Action — Apply patch";
        const news = Array.from({ length: 7 }, (_, index) => ({
            id: String(index),
            title: `Article ${index}`,
            keywords: ["Email", "Patch"],
            url: `https://example.org/${index}`,
            published: new Date(),
            summary: index === 4 ? example : undefined,
        }));
        const template = await Bun.file("src/resources/index.html").text();
        const html = template.replace("<!--entry-->", NewsComponent({ news }).join(""));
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
                case "/feed.css":
                    return route.fulfill({ path: "src/resources/feed.min.css" });
                case "/theme.js":
                    return route.fulfill({ path: "src/resources/theme.js" });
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
                                    ? { status: "failed", reason: "validation" }
                                    : {
                                          status: "ready",
                                          summary:
                                              id === "2"
                                                  ? "• Source — Publisher text."
                                                  : ["4", "6"].includes(id)
                                                    ? example
                                                    : `Summary ${id}`,
                                      },
                            ]),
                        ),
                    });
                default:
                    return route.abort();
            }
        });
        await page.goto("http://feed.test/");
        await page.locator("#retrySummaries").waitFor();
        expect(await page.locator("tbody dt.source").innerText()).toBe("Source");
        expect(await page.locator("tbody dt").count()).toBe(4);
        for (const width of [1280, 375]) {
            await page.setViewportSize({ width, height: 820 });
            for (const dark of [false, true]) {
                expect(await page.getAttribute("#theme", "aria-pressed")).toBe(String(dark));
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
                    width,
                );
                const result = await new AxeBuilder({ page })
                    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
                    .analyze();
                expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
                await page.focus("#theme");
                await page.keyboard.press("Enter");
            }
        }
        await page.click("#theme");
        await page.reload();
        expect(await page.getAttribute("#theme", "aria-pressed")).toBe("true");
        const rows = () =>
            page
                .locator("tbody tr")
                .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-id")));
        await page.locator("#retrySummaries").waitFor();
        expect(await page.locator('tr[data-id="6"] .summary').getAttribute("data-status")).toContain(
            "Could not verify",
        );
        expect(await page.innerText("#summaryProgress")).toContain("Summaries ready: 6/7");
        await page.click("#toggleSummaries");
        expect(await page.locator("tbody .summary:visible").count()).toBe(0);
        await page.click("#toggleSummaries");
        expect(await page.locator("tbody .summary:visible").count()).toBe(7);
        expect(await page.isDisabled("#resetFilter")).toBe(true);
        await page.fill("#newsCount", "2");
        await page.locator("#applyFilter").press("Enter");
        expect(await rows()).toEqual(["0", "1"]);
        expect(rankings).toBe(0);
        await page.locator("#topNews").press("Enter");
        await page.getByText(/AI ranking/).waitFor();
        expect(await rows()).toEqual(ranked);
        expect(requested).toEqual([]);
        await page.locator("#retrySummaries").press("Enter");
        await page.locator("#retrySummaries").waitFor({ state: "hidden" });
        expect(requested).toEqual(["6"]);
        expect(await page.locator("tbody tr:first-child dt").allTextContents()).toEqual([
            "Issue",
            "Impact",
            "Action",
        ]);
        expect(await page.locator("tbody tr:first-child dd").first().innerText()).toBe("Unsafe <markup>");
        expect(await rows()).toEqual(ranked);
        expect(rankings).toBe(1);
        await page.click("#toggleSummaries");
        await page.evaluate(() => {
            const write = window.writeXlsxFile;
            if (!write) throw new Error("Missing Excel writer");
            window.writeXlsxFile = (rows, options) => {
                sessionStorage.setItem(
                    "export",
                    JSON.stringify(rows.map((row) => row.map((cell) => cell.value))),
                );
                return write(rows, options);
            };
        });
        const download = page.waitForEvent("download", { timeout: 5000 });
        await page.click("#exportExcel");
        const workbook = await download;
        expect(workbook.suggestedFilename()).toBe("Security_News.xlsx");
        expect(await workbook.failure()).toBeNull();
        expect((await Bun.file(await workbook.path()).bytes()).slice(0, 2)).toEqual(new Uint8Array([80, 75]));
        const exported = await page.evaluate(() => JSON.parse(sessionStorage.getItem("export") ?? "null"));
        expect(exported[0]).toEqual(["Title", "Keywords", "Summary", "Date", "URL"]);
        const dates = await page.locator("tbody time").allTextContents();
        expect(exported.slice(1)).toEqual(
            ranked.map((id, i) => [
                `Article ${id}`,
                "Email, Patch",
                ["4", "6"].includes(id) ? example : `Summary ${id}`,
                dates[i],
                `https://example.org/${id}`,
            ]),
        );
        await page.locator("#resetFilter").press("Enter");
        expect(await rows()).toEqual(news.map((article) => article.id));
        expect(await page.isDisabled("#resetFilter")).toBe(true);
    } finally {
        await browser.close();
    }
}, 30000);
