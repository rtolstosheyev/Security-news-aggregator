# Prepare a briefing

In local mode, **Top 5** ranks topic matches and **Source** shows a publisher excerpt. The AI controls and quota guidance below apply when a model provider is configured.

[Home](../README.md) · [Configuration](configuration.md) · [Operations](operations.md)

![Latest articles in date order with keywords, source links and the summary column hidden](screenshots/latest-feed.png)

*The desktop view shows the publisher and date above each headline. Hiding summaries leaves generation running.*

For a weekly review, start with the checked-in previous-week window. Use **AI Top 5** to identify five items for discussion. Review the links and impact claims, then export once the summary counter has finished.

| Control | What changes |
| --- | --- |
| Show latest → Apply | Shows the newest N articles in the loaded feed. No AI request. |
| Reset | Restores all loaded rows in date order. Reload the page to fetch a newer feed. |
| AI Top 5 | Ranks the full stored selection, even after Apply. If ranking fails, the current selection stays visible. |
| Hide / Show Summaries | Toggles the column. Background generation continues. |
| Retry Summaries | Appears for failed articles in the selection and retries those IDs only. |
| Export to Excel | Downloads `Security_News.xlsx` in the displayed order. Includes title, keywords, available summary, date and URL, even when the summary column is hidden. |
| Article headline ↗ | Opens the publisher’s article in a new tab for verification. |
| Moon icon | Switches between light and dark mode. The feed follows your system preference on first visit and saves your choice in this browser when storage is available. |

## Read the summaries

Enter **2** under **Show latest**, select **Apply**, then choose **Show Summaries** if the column is hidden.

![Two articles with labeled summary rows beside each headline](screenshots/article-summaries.png)

*The toolbar now shows **Hide Summaries**. Exporting at this point downloads only these two rows. The screenshots use synthetic articles and example summaries.*

Read **Issue** (alert icon) for the problem, **Impact** (pulse icon) for the consequences and **Action** (check mark) for a reported fix. The blue labels group facts by type. Impact and Action appear only when supported by the article. Excel retains the original bullet text. Missing or unsupported details are omitted. If the Issue cannot be verified, **Source** identifies a sentence taken directly from the publisher’s article or RSS description. If no suitable sentence is available, the row explains the failure and offers a retry through **Retry Summaries**. Verify important claims against the source before acting. A failed or pending summary leaves the exported summary cell empty.

## Mobile and keyboard navigation

Below 900 pixels wide, each article stacks its headline, keywords and summary vertically. The download icon in the header exports the same spreadsheet as **Export to Excel** on desktop.

Use **Tab** to reach **Skip to articles** at the top of the page, then press **Enter** to move past the toolbar. Use **Enter** to open a focused headline or activate a button. Changes to the selection, pending summaries and errors appear in status regions.

<details>
<summary>Preview the mobile feed in dark mode</summary>

<img src="screenshots/mobile-dark.png" width="320" alt="Mobile dark theme with two selected security stories, keyword tags and labeled AI summaries">

</details>

## Groq daily quota

Our test organization reached **100 requests per day (RPD)** for `qwen/qwen3.8-27b`. Your limit may differ. Feed ranking, uncached AI Top 5 requests and new summaries share the budget. Reading cached summaries, filtering rows and exporting to Excel use no AI requests.

If AI features pause, check [the quota and retry guide](operations.md#groq-daily-quota) before retrying.

## Upgrading an existing deployment

1. [Validate the configuration](configuration.md#startup-check) before rebuilding. Rename `excluded_topics` to `exclude_topics` in older YAML files.
2. Check [readiness and refresh outcomes](operations.md#monitor-the-running-process) after deployment. A ready instance can still be serving yesterday’s feed.
3. If summaries stall, follow the [Groq recovery diagram](operations.md#groq-daily-quota). Saved summaries remain available during a cooldown.
