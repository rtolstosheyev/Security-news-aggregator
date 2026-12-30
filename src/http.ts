import { browserScript } from "./client";
import { quota } from "./services/quota";
import { openapi, retryIds } from "./api";
import type { News } from "./dao/db";
import { NewsComponent } from "./resources/components/News";
import { counters, log } from "./telemetry";
import type { SummaryQueue } from "./workers/summaryMaker";

const assets = new Map([
    ["/favicon.ico", "src/resources/favicon.ico"],
    ["/favicon.svg", "src/resources/favicon.svg"],
    ["/feed.css", "src/resources/feed.min.css"],
    ["/theme.js", "src/resources/theme.js"],
    ["/write-excel-file.min.js", "node_modules/write-excel-file/bundle/write-excel-file.min.js"],
]);
interface Services {
    local?: boolean;
    read: (bypass?: boolean) => Promise<News[]>;
    rank: (news: News[]) => Promise<string[]>;
    summaries: SummaryQueue;
    state: { refreshing: boolean; lastPublishedAt: string | null; outcome: string };
}

// A shared budget protects the provider quota even behind a reverse proxy.
function budget(limit: number) {
    let calls = 0;
    let reset = 0;
    return () => {
        const now = Date.now();
        if (now >= reset) {
            calls = 0;
            reset = now + 60000;
        }
        if (++calls <= limit) return;
        counters.rateLimited++;
        return new Response("Try again later", {
            status: 429,
            headers: { "Retry-After": String(Math.ceil((reset - now) / 1000)) },
        });
    };
}

function cooldown() {
    return new Response("AI quota cooldown", {
        status: 429,
        headers: { "Retry-After": String(quota.remaining()) },
    });
}

export async function createHandler({ local = false, read, rank, summaries, state }: Services) {
    const html = await Bun.file("src/resources/index.html").text();
    const [before, after] = (local ? html.replace("AI Top 5", "Top 5") : html).split("<!--entry-->");
    const script = await browserScript();
    const topBudget = budget(30);
    const retryBudget = budget(5);
    let ranking: { key: string; expires: number; ids: Promise<string[]> } | undefined;

    async function route(req: Request, path: string) {
        const get = req.method === "GET" || req.method === "HEAD";
        if (get && (path === "/health" || path === "/health/live")) {
            return Response.json({ status: "ok", timestamp: new Date().toISOString() });
        }
        if (get && path === "/health/ready") {
            const count = (await read(true)).length;
            return Response.json(
                { status: count ? "ready" : "empty", articles: count, ...state },
                { status: count ? 200 : 503 },
            );
        }
        if (get && path === "/openapi.json") return Response.json(openapi);
        if (get && path === "/metrics") {
            const queue = { ready: 0, queued: 0, generating: 0, failed: 0 };
            for (const item of Object.values(summaries.snapshot())) queue[item.status]++;
            return Response.json({
                aiRetryAfterSeconds: quota.remaining(),
                uptimeSeconds: Math.floor(process.uptime()),
                ...state,
                queue,
                ...counters,
            });
        }
        if (get && path === "/") {
            const rows = NewsComponent({ news: await read() });
            return new Response(before + rows.join("") + after, {
                headers: { "Content-Type": "text/html; charset=utf-8" },
            });
        }

        if (req.method === "POST" && req.headers.get("sec-fetch-site") === "cross-site") {
            return new Response("Cross-site requests denied", { status: 403 });
        }
        if (req.method === "POST" && path === "/api/top") {
            const limited = topBudget();
            if (limited) return limited;
            const news = await read();
            const key = JSON.stringify(news.map((item) => [item.id, item.title]));
            if (ranking?.key !== key || Date.now() >= ranking.expires) {
                const ids = rank(news);
                ranking = { key, ids, expires: Date.now() + 5000 };
                ids.catch(() => {
                    if (ranking?.ids === ids) ranking = undefined;
                });
            }
            try {
                return Response.json(await ranking.ids);
            } catch {
                log("top.failed");
                if (quota.remaining()) return cooldown();
                return new Response("Ranking unavailable", { status: 503 });
            }
        }
        if (path === "/api/summaries" && (get || req.method === "POST")) {
            if (!get) {
                const parsed = retryIds.safeParse(await req.json().catch(() => null));
                if (!parsed.success) return new Response("Expected 1–100 article IDs", { status: 400 });
                if (state.refreshing) return new Response("Refresh in progress", { status: 409 });
                if (quota.remaining()) return cooldown();
                const limited = retryBudget();
                if (limited) return limited;
                summaries.retry(parsed.data);
            }
            return Response.json(summaries.snapshot(), {
                headers: { "X-Feed-Refreshing": String(state.refreshing) },
            });
        }
        if (get && path === "/script.js")
            return new Response(script, { headers: { "Content-Type": "text/javascript" } });
        const file = assets.get(path);
        if (get && file) return new Response(Bun.file(file));
        return new Response("Not found", { status: 404 });
    }

    return async (req: Request) => {
        const path = new URL(req.url).pathname;
        let response: Response;
        try {
            response = await route(req, path);
        } catch {
            log("http.unavailable");
            response = Response.json({ status: "unavailable" }, { status: 503 });
        }
        response.headers.set("Cache-Control", assets.has(path) ? "no-cache" : "no-store");
        response.headers.set(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
        );
        response.headers.set("X-Content-Type-Options", "nosniff");
        response.headers.set("Referrer-Policy", "no-referrer");
        response.headers.set("X-Frame-Options", "DENY");
        return response;
    };
}
