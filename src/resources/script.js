const byId = id => document.getElementById(id);
const table = byId("newsTable");
const body = table.tBodies[0];
const articles = [...body.rows];
const byArticle = new Map(articles.map(row => [row.dataset.id, row]));
const input = byId("newsCount");
const reset = byId("resetFilter");
const topButton = byId("topNews");
const summarize = byId("getSummary");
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
    summarize.disabled = empty || !!operation ||
        selected.every(row => row.cells[2].textContent.trim());
}

function display(rows, isRanked = false) {
    operation?.abort();
    operation = undefined;
    selected = rows;
    ranked = isRanked;
    body.replaceChildren(...rows);
    input.value = rows.length || "";
    const ready = rows.filter(row => row.cells[2].textContent.trim()).length;
    const showSummary = ready > 0;
    table.tHead.rows[0].cells[2].hidden = !showSummary;
    for (const row of rows) {
        row.cells[2].hidden = !showSummary;
        row.cells[2].dataset.status = "Not generated yet";
    }
    byId("counter").textContent = `Showing ${rows.length} of ${articles.length} articles${ranked ? " · AI ranking" : ""}`;
    message.textContent = ready < rows.length
        ? `Summaries ready: ${ready}/${rows.length}. Click Generate Summaries for the rest.`
        : "";
    controls();
}

input.max = articles.length;
const count = Number(new URLSearchParams(location.search).get("count"));
display(Number.isInteger(count) && count > 0 ? articles.slice(0, count) : articles);

function clearQuery() {
    if (location.search) history.replaceState(null, "", location.pathname);
}

byId("filters").onsubmit = event => {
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
        const rows = ids.map(id => byArticle.get(id));
        if (rows.some(row => !row) || rows.length !== Math.min(5, articles.length)) {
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

summarize.onclick = async () => {
    operation = new AbortController();
    const { signal } = operation;
    controls();
    const missing = selected.filter(row => !row.cells[2].textContent.trim());
    table.tHead.rows[0].cells[2].hidden = false;
    for (const row of selected) row.cells[2].hidden = false;
    for (const row of missing) row.cells[2].dataset.status = "Queued";
    let failed = 0;
    for (const [index, row] of missing.entries()) {
        row.cells[2].dataset.status = "Generating…";
        message.textContent = `Generating summary ${index + 1} of ${missing.length}…`;
        try {
            const summary = await request("/api/summary?id=" + encodeURIComponent(row.dataset.id), signal);
            if (signal.aborted) return;
            if (!summary) throw new Error("No summary");
            row.cells[2].textContent = summary;
        } catch {
            if (signal.aborted) return;
            row.cells[2].dataset.status = "Unavailable — retry";
            failed++;
        }
    }
    operation = undefined;
    message.textContent = failed ? `${failed} unavailable. Retry with Generate Summaries.` : "Summaries ready.";
    controls();
};

excel.onclick = () => {
    if (!window.XLSX) {
        message.textContent = "Excel export could not load. Check your connection and reload.";
        return;
    }
    const data = [["Title", "Keywords", "Summary", "Date", "URL"]];
    for (const { cells } of selected) {
        data.push([
            cells[0].textContent.trim(),
            [...cells[1].children].map(el => el.textContent).join(", "),
            cells[2].textContent.trim(),
            cells[3].textContent.trim(),
            cells[5].textContent.trim(),
        ]);
    }
    const sheet = XLSX.utils.aoa_to_sheet(data);
    sheet["!rows"] = data.map(row => ({ hpt: 16 * row[2].split("\n").length + 4 }));
    sheet["!cols"] = [65, 40, 85, 24, 55].map(wch => ({ wch }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Security News");
    XLSX.writeFile(book, "Security_News.xlsx");
};
