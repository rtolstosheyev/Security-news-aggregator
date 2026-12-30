import type { FailureReason } from "../services/summaryError";
import type { SummarySnapshot } from "../api";
declare global {
    interface Window {
        writeXlsxFile?: (
            rows: { value: string; type: StringConstructor; wrap: boolean }[][],
            options: { columns: { width: number }[]; sheet: string },
        ) => { toFile: (name: string) => Promise<unknown> };
    }
}
function required<T>(value: T | null | undefined): T {
    if (value == null) throw new Error("Missing feed markup");
    return value;
}
function byId<T extends HTMLElement = HTMLElement>(id: string, kind: new () => T) {
    const node = document.getElementById(id);
    if (!(node instanceof kind)) throw new Error(`Missing control ${id}`);
    return node;
}
function articleId(row: HTMLTableRowElement) {
    return required(row.dataset.id);
}

const theme = byId("theme", HTMLButtonElement);
function reflectTheme() {
    const dark = document.documentElement.classList.contains("dark");
    theme.setAttribute("aria-pressed", String(dark));
    theme.title = dark ? "Switch to light mode" : "Switch to dark mode";
}
reflectTheme();
theme.onclick = () => {
    const dark = document.documentElement.classList.toggle("dark");
    reflectTheme();
    try {
        localStorage.setItem("feed-theme", dark ? "dark" : "light");
    } catch {
        /* Storage may be disabled. */
    }
};
const table = byId("newsTable", HTMLTableElement);
const body = required(table.tBodies[0]);
const summaryHeader = required(table.tHead?.rows[0]?.cells[1]);
const articles = [...body.rows];
const symbols = {
    Source: "M3 4h6v12H3z M11 4h6v12h-6z",
    Issue: "M10 2a8 8 0 1 0 0 16 8 8 0 1 0 0-16M10 6v5m0 3v.1",
    Impact: "M2 10h4l3-7 3 14 3-7h3",
    Action: "M3 10l5 5 9-10",
};
function showSummary(cell: HTMLTableCellElement, text: string) {
    if (!text.trim() || cell.dataset.summary === text) return;
    cell.dataset.summary = text;
    delete cell.dataset.status;
    const lines = text
        .trim()
        .split("\n")
        .map((line) => /^• (Issue|Impact|Action|Source) — (.+)$/.exec(line));
    const list = document.createElement("dl");
    for (const match of lines) {
        if (!match?.[1] || !match[2]) {
            cell.textContent = text;
            return;
        }
        const name = match[1] as keyof typeof symbols;
        const term = document.createElement("dt");
        const value = document.createElement("dd");
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        const path = document.createElementNS(icon.namespaceURI, "path");
        icon.setAttribute("viewBox", "0 0 20 20");
        icon.setAttribute("aria-hidden", "true");
        path.setAttribute("d", symbols[name]);
        icon.append(path);
        term.className = name.toLowerCase();
        term.append(icon, name);
        value.textContent = match[2];
        list.append(term, value);
    }
    cell.replaceChildren(list);
}
for (const row of articles) {
    const cell = required(row.cells[1]);
    showSummary(cell, cell.textContent);
}
const byArticle = new Map(articles.map((row) => [articleId(row), row]));
const input = byId("newsCount", HTMLInputElement);
const reset = byId("resetFilter", HTMLButtonElement);
const topButton = byId("topNews", HTMLButtonElement);
const rankingLabel = topButton.textContent.includes("AI") ? "AI ranking" : "Topic ranking";
const toggle = byId("toggleSummaries", HTMLButtonElement);
const retry = byId("retrySummaries", HTMLButtonElement);
const progress = byId("summaryProgress", HTMLElement);
let visible = true;
let states: SummarySnapshot = {};
let polling = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const excel = byId("exportExcel", HTMLButtonElement);
const message = byId("status", HTMLElement);
let selected = articles;
let ranked = false;
let operation: AbortController | undefined;

function controls() {
    const empty = !articles.length;
    byId("feed", HTMLElement).hidden = empty;
    input.disabled = byId("applyFilter", HTMLButtonElement).disabled = excel.disabled = empty;
    reset.disabled = !ranked && selected.length === articles.length;
    topButton.disabled = empty || ranked || !!operation;
    toggle.disabled = empty;
}

function failedIds() {
    return selected.filter((row) => states[articleId(row)]?.status === "failed").map((row) => articleId(row));
}

function renderSummaries() {
    toggle.textContent = visible ? "Hide Summaries" : "Show Summaries";
    toggle.setAttribute("aria-expanded", String(visible));
    summaryHeader.hidden = !visible;
    let ready = 0;
    for (const row of selected) {
        const cell = required(row.cells[1]);
        cell.hidden = !visible;
        if (cell.textContent.trim()) ready++;
    }
    const failed = failedIds().length;
    retry.hidden = !failed;
    retry.disabled = polling;
    retry.textContent = `Retry Summaries (${failed})`;
    progress.textContent =
        ready === selected.length
            ? ""
            : `Summaries ready: ${ready}/${selected.length}${failed ? ` · ${failed} failed` : ""}`;
}

toggle.onclick = () => {
    visible = !visible;
    renderSummaries();
};

const failures: Record<FailureReason, string> = {
    source: "Could not read the article. Open the headline to view the source.",
    quota: "AI limit reached. Retry after the cooldown.",
    provider: "AI service unavailable. Retry shortly.",
    validation: "Could not verify the summary. Check the original article.",
    storage: "Could not save the summary. Retry shortly.",
    unknown: "Summary failed. Retry or open the original article.",
};
async function updateSummaries(ids?: string[]) {
    if (polling) return;
    clearTimeout(timer);
    polling = true;
    retry.disabled = true;
    let pending = false;
    try {
        const response = await fetch(
            "/api/summaries",
            ids
                ? {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(ids),
                  }
                : {},
        );
        if (response.status === 429 || response.status === 409) {
            progress.textContent =
                response.status === 429
                    ? `Retry limit reached. Try again in ${response.headers.get("Retry-After")} seconds.`
                    : "Feed refresh in progress. Try again shortly.";
            timer = setTimeout(() => updateSummaries(), 10000);
            return;
        }
        if (!response.ok) throw new Error("Status unavailable");
        const refreshing = response.headers.get("X-Feed-Refreshing") === "true";
        states = await response.json();
        for (const row of articles) {
            const state = states[articleId(row)];
            const cell = required(row.cells[1]);
            if (state?.summary) showSummary(cell, state.summary);
            if (cell.textContent.trim()) continue;
            if (!state && refreshing) {
                pending = true;
                cell.dataset.status = "Refreshing feed…";
                continue;
            }
            if (state?.status === "queued" || state?.status === "generating") pending = true;
            cell.dataset.status =
                {
                    queued: "Queued",
                    generating: "Generating…",
                    failed: failures[state?.reason ?? "unknown"],
                    ready: "",
                }[state?.status ?? "ready"] || "Feed changed · reload";
        }
    } catch {
        pending = true;
        progress.textContent = "Cannot check summaries. Reconnecting…";
        timer = setTimeout(() => updateSummaries(), 10000);
        return;
    } finally {
        polling = false;
        retry.disabled = false;
    }
    renderSummaries();
    if (pending) timer = setTimeout(() => updateSummaries(), 4000);
}

retry.onclick = () => updateSummaries(failedIds());

function display(rows: HTMLTableRowElement[], isRanked = false) {
    operation?.abort();
    operation = undefined;
    selected = rows;
    ranked = isRanked;
    body.replaceChildren(...rows);
    input.value = String(rows.length || "");
    renderSummaries();
    byId("counter", HTMLElement).textContent =
        `Showing ${rows.length} of ${articles.length} articles${ranked ? ` · ${rankingLabel}` : ""}`;
    message.textContent = "";
    controls();
}

input.max = String(articles.length);
const count = Number(new URLSearchParams(location.search).get("count"));
display(Number.isInteger(count) && count > 0 ? articles.slice(0, count) : articles);

async function waitForFeed() {
    const hint = byId("feedMessage", HTMLElement);
    try {
        const response = await fetch("/health/ready");
        const health = await response.json();
        if (response.ok) {
            location.reload();
            return;
        }
        if (!health.refreshing) {
            hint.textContent = "No articles available. Check the date range and feed status.";
            return;
        }
        hint.textContent = "Loading the first feed…";
        setTimeout(waitForFeed, 5000);
    } catch {
        hint.textContent = "Feed unavailable. Reload to try again.";
    }
}

if (!articles.length) waitForFeed();
else if (articles.some((row) => !required(row.cells[1]).textContent.trim())) updateSummaries();

function clearQuery() {
    if (location.search) history.replaceState(null, "", location.pathname);
}

byId("filters", HTMLElement).onsubmit = (event) => {
    event.preventDefault();
    clearQuery();
    display(articles.slice(0, input.valueAsNumber));
};
reset.onclick = () => {
    clearQuery();
    display(articles);
};

async function request(path: string, signal: AbortSignal): Promise<string[] | null> {
    const response = await fetch(path, { method: "POST", signal });
    if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After"));
        message.textContent = `Ranking paused. Try again in ${seconds} seconds.`;
        return null;
    }
    if (!response.ok) throw new Error("Request failed");
    return response.json();
}

topButton.onclick = async () => {
    operation = new AbortController();
    const { signal } = operation;
    controls();
    message.textContent = "Ranking the full feed…";
    try {
        const ids = await request("/api/top", signal);
        if (signal.aborted) return;
        if (ids === null) {
            operation = undefined;
            controls();
            return;
        }
        const rows = ids.map((id) => required(byArticle.get(id)));
        if (new Set(ids).size !== ids.length || rows.length !== Math.min(5, articles.length)) {
            throw new Error("Feed changed");
        }
        clearQuery();
        display(rows, true);
    } catch {
        if (signal.aborted) return;
        operation = undefined;
        message.textContent = "Ranking unavailable. Your selection is unchanged. Please try again later.";
        controls();
    }
};

excel.onclick = async () => {
    if (!window.writeXlsxFile) {
        message.textContent = "Excel export could not load. Check your connection and reload.";
        return;
    }
    const data = [["Title", "Keywords", "Summary", "Date", "URL"]];
    for (const { cells } of selected) {
        data.push([
            required(cells[0]?.querySelector(".title")).textContent.trim(),
            [...required(cells[0]).querySelectorAll(".tag")].map((el) => el.textContent).join(", "),
            required(cells[1]).dataset.summary ?? "",
            required(cells[0]?.querySelector("time")).textContent.trim(),
            required(cells[0]?.querySelector("a")?.getAttribute("href")),
        ]);
    }
    try {
        const rows = data.map((row) => row.map((value) => ({ value, type: String, wrap: true })));
        const columns = [65, 40, 85, 24, 55].map((width) => ({ width }));
        await window.writeXlsxFile(rows, { columns, sheet: "Security News" }).toFile("Security_News.xlsx");
    } catch {
        message.textContent = "Excel export failed. Please try again.";
    }
};
