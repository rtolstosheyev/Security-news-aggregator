import type { News } from "../../dao/db";

interface NewsProps {
    news: News[];
}

export function NewsComponent({ news }: NewsProps, isSummary: boolean) {
    return news
        .map((e) => ({ ...e, published: new Date(e.published) }))
        .map((item) => {
            const formattedDate = item.published.toLocaleDateString("en-US", {
                weekday: "long", // Friday
                month: "long", // March
                day: "numeric", // 14
            });

            return `
        <tr data-id="${Bun.escapeHTML(item.id)}">
          <td class="text-break">${Bun.escapeHTML(item.title)}</td>
          <td class="word-break">
            ${item.keywords
                .map(
                    (keyword) =>
                        `<span class="badge rounded-pill bg-warning text-dark me-1">${Bun.escapeHTML(keyword)}</span>`,
                )
                .join(" ")}
          </td>
          <td class="word-break" style="white-space:pre-line;min-width:18em" ${!isSummary ? "hidden" : ""} >${Bun.escapeHTML(item.summary || "")}</td>
          <td class="word-break">
            <div class="p-2 bg-light border rounded text-center">
              <small class="text-muted">${formattedDate}</small>
            </div>
          </td>
          <td class="word-break">
            <a
              href="${Bun.escapeHTML(item.url)}"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-sm btn-primary"
            >
              Open
            </a>
          </td>
          <td hidden>${Bun.escapeHTML(item.url)}</td>
        </tr>
      `;
        });
}
