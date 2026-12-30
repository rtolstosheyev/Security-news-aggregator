import type { News } from "../../dao/db";

const escapeHtml = Bun.escapeHTML;
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

function article(item: News) {
    const url = escapeHtml(item.url);
    const host = escapeHtml(new URL(item.url).hostname.replace(/^www\./, ""));
    return `<div class="meta flex flex-wrap gap-x-2 mb-2"><span>${host}</span><time datetime="${item.published.toISOString()}">${date.format(item.published)}</time></div>
 <a href="${url}" target="_blank" rel="noopener noreferrer" class="headline"><span class="title">${escapeHtml(item.title)}</span><span class="sr-only"> (opens in a new tab)</span></a>`;
}
function keywords(words: string[]) {
    return words.map((word) => `<span class="tag">${escapeHtml(word)}</span>`).join(" ");
}

export function NewsComponent({ news }: { news: News[] }) {
    return news.map(
        (item) => `<tr data-id="${escapeHtml(item.id)}">
<td>${article(item)}<div class="tags">${keywords(item.keywords)}</div></td>
<td class="summary">${escapeHtml(item.summary || "")}</td>
</tr>`,
    );
}
