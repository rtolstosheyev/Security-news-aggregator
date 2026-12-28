const byId = (id) => document.getElementById(id);
const table = byId("newsTable");
const body = table.tBodies[0];
const articles = [...body.rows];
const byArticle = new Map(articles.map((row) => [row.dataset.id, row]));
const input = byId("newsCount");
const reset = byId("resetFilter");
const topButton = byId("topNews");
const toggle = byId("toggleSummaries");
const retry = byId("retrySummaries");
const progress = byId("summaryProgress");
let visible = true;
let states = {};
let polling = false;
let timer;
const excel = byId("exportExcel");
const message = byId("status");
let selected = articles;
let ranked = false;
let operation;

function controls() {
    const empty = !articles.length;
    input.disabled = byId("applyFilter").disabled = excel.disabled = empty;
    reset.disabled = !ranked && selected.length === articles.length;
    topButton.disabled = empty || ranked || !!operation;
    toggle.disabled = empty;
}

function failedIds() {
    return selected.filter((row) => states[row.dataset.id]?.status === "failed").map((row) => row.dataset.id);
}

function renderSummaries() {
    toggle.textContent = visible ? "Hide Summaries" : "Show Summaries";
    toggle.setAttribute("aria-expanded", String(visible));
    table.tHead.rows[0].cells[2].hidden = !visible;
    let ready = 0;
    for (const row of selected) {
        const cell = row.cells[2];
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

async function updateSummaries(ids) {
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
            const state = states[row.dataset.id];
            const cell = row.cells[2];
            if (state?.summary) cell.textContent = state.summary;
            if (cell.textContent.trim()) continue;
            if (!state && refreshing) {
                pending = true;
                cell.dataset.status = "Refreshing feed…";
                continue;
            }
            if (state?.status === "queued" || state?.status === "generating") pending = true;
            cell.dataset.status =
                { queued: "Queued", generating: "Generating…", failed: "Unavailable" }[state?.status] ||
                "Feed changed · reload";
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

function display(rows, isRanked = false) {
    operation?.abort();
    operation = undefined;
    selected = rows;
    ranked = isRanked;
    body.replaceChildren(...rows);
    input.value = rows.length || "";
    renderSummaries();
    byId("counter").textContent =
        `Showing ${rows.length} of ${articles.length} articles${ranked ? " · AI ranking" : ""}`;
    message.textContent = "";
    controls();
}

input.max = articles.length;
const count = Number(new URLSearchParams(location.search).get("count"));
display(Number.isInteger(count) && count > 0 ? articles.slice(0, count) : articles);

async function waitForFeed() {
    const hint = byId("feedMessage");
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
else if (articles.some((row) => !row.cells[2].textContent.trim())) updateSummaries();

function clearQuery() {
    if (location.search) history.replaceState(null, "", location.pathname);
}

byId("filters").onsubmit = (event) => {
    event.preventDefault();
    clearQuery();
    display(articles.slice(0, input.valueAsNumber));
};
reset.onclick = () => {
    clearQuery();
    display(articles);
};

async function request(path, signal) {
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
        const rows = ids.map((id) => byArticle.get(id));
        if (rows.some((row) => !row) || rows.length !== Math.min(5, articles.length)) {
            throw new Error("Feed changed");
        }
        clearQuery();
        display(rows, true);
    } catch {
        if (signal.aborted) return;
        operation = undefined;
        message.textContent = "AI ranking unavailable. Your selection is unchanged. Please try again later.";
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
            cells[0].textContent.trim(),
            [...cells[1].children].map((el) => el.textContent).join(", "),
            cells[2].textContent.trim(),
            cells[3].textContent.trim(),
            cells[5].textContent.trim(),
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
