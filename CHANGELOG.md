# Changelog

## 1.4.0 (2026-12-02)

- **JWT decoding**: a JSON Web Token sent in `Authorization` (or any other header) is decoded in the **Headers** tab: subject, email, issuer, audience, issue time, and whether it expires soon. A token that had already expired when the request was sent gets an **Expired token** flag at the top of the details, which explains most 401s at a glance.
- **Repeated calls**: identical requests (same method, URL and body) sent within 2 s of each other get a **×N** badge, so duplicate fetches and refetch loops stand out.
- **Hide noisy requests**: right-click a row (or Shift+F10), or use the Copy menu, and choose **Hide requests like this** to keep analytics or polling calls out of the list. REST calls are matched by method and path (ids such as `/users/42` count as `/users/:id`), GraphQL by operation name. The toolbar shows how many are hidden; show them again in Settings.
- **Operation stats** (chart button in the toolbar): calls, errors, average and slowest time, total time and size per operation or endpoint, for the requests matching the filters. Sort by any column; click a name to list its calls.
- **Copy as Python (requests)** and **Copy as axios**, credentials redacted like cURL and fetch().
- **Export** to a **Postman collection** (GraphQL keeps its query and variables), and to ready-made test mocks for **Playwright** (`page.route`), **MSW 2** handlers or **Cypress** (`cy.intercept`): your captured responses served in tests, GraphQL matched by operation name (same variables preferred), REST by method and URL.
- No new permissions and no new libraries.

## 1.3.1 (2026-11-27)

- Fix: in a scrolled WebSocket **Event stream**, messages were drawn over the sticky Data / Length / Time header.

## 1.3.0 (2026-11-27)

- **No more hangs in big apps**: the WebSocket check asked DevTools for its whole network log, which on a dev server with a thousand modules is tens of MB, and DevTools froze while building it. WebSockets now have their own **WS** view (next to the filters) and are captured only while it is open; **REST + GQL** never touches that API.
- Lighter: binary REST bodies and bodies over the size limit are no longer copied out of DevTools; images, media segments and fonts fetched by script are not listed; REST bodies are parsed only when you open them; only the newest 100 MB of responses are kept in memory.
- Faster: search remembers its matches, so new traffic no longer rescans every stored response; each distinct GraphQL document is parsed and formatted once; a formatted response is reused when you switch tabs; plain-text views no longer scan for foldable blocks on every scroll.
- Code search: the 🔍 button puts the cursor in the search box, the match count shows next to it (**3 of 12**), and the search bar stays in view while you scroll.
- REST rows show their method in colour: GET green, POST orange, PUT blue, PATCH purple, DELETE red.
- The details pane shows only requests of the view you are in (REST + GQL or WS).

## 1.2.1 (2026-11-05)

- **Faster, no more periodic freezes**: the WebSocket check asked DevTools for the whole network log (about 6 MB on a busy page) every 2 seconds, stalling DevTools for up to 0.4 s each time. It now runs every 2 s only while a socket is selected, the **WS** filter is on or the page is loading, every 15 s otherwise, and never more than ~10% of the time.
- The **Event stream** renders only the messages in view: a socket with 2,000 messages opens in under 40 ms instead of ~360 ms and no longer freezes the panel as new messages arrive.
- The details pane no longer re-renders whenever another request arrives or you type in search, and the code editor loads in the background so the first click is instant.
- **Request + Response** stays side by side down to narrow panes, and each column scrolls on its own. REST calls show their query parameters and body boxed like a GraphQL query and its variables (with a copy button).
- Shorter search placeholder; hover the search box to see everything it searches.

## 1.2.0 (2026-11-04)

- **WebSockets**: every WebSocket connection, GraphQL or not, gets a row (**W** badge, **WS · N** messages) with an **Event stream** tab: sent ↑ / received ↓ messages with time and size, a filter, and a full formatted view of any message. Binary frames are shown as base64.
- Filters: **REST + GQL + WS**, new **WS** filter; **Subscriptions** moved into a new **More filters** dropdown together with Persisted queries, Batched requests and Slow (over 1 s).
- **Request + Response** tab shows what was sent and what came back side by side.
- The Query tab shows the variables right under the query (the Variables tab stays).
- **Copy authorization token**: the `Authorization` header value without `Bearer`.
- Long URLs wrap onto more lines instead of being cut off.
- The record button now says **Stop** / **Record**.
- The "collapse all / expand all" buttons have distinct icons and no longer appear on plain-text views (Raw), where there is nothing to fold.
- Search also matches WebSocket messages; `Ctrl/⌘+C` copies the URL of REST and WebSocket rows.

## 1.1.0 (2026-11-03)

- **REST calls**: every fetch/XHR request that is not GraphQL is listed too, with an **R** badge and a **Request** tab (query parameters and body). Can be turned off in Settings.
- Filters: **All** is now **REST + GQL**; **Queries** and **Mutations** are one **Queries & Mutations** filter (the **Q** / **M** badge tells them apart, persisted queries included); new **REST** filter.
- Copy **query + variables** together as a GraphQL request body; copy a REST call's request body.
- Search also matches request bodies.
- Larger, easier-to-read text and rows in the list and details.
- New store artwork.

## 1.0.0 (2026-10-31)

First public release.

- GraphQL DevTools panel for Chrome and Edge (Manifest V3, `storage` permission only).
- Payload-based detection: POST, GET, `application/graphql`, form-urlencoded, multipart uploads, persisted queries, batching.
- Streams: WebSocket (`graphql-transport-ws`, `subscriptions-transport-ws`), SSE, `@defer`/`@stream` multipart.
- Query, Variables, Response, Raw, Headers, Timing and Replay tabs, with CodeMirror 6 viewers.
- Edit & replay from the page; copy as cURL/`fetch()`; HAR and JSON export; HAR import.
- Search, type/outcome/status filters, keyboard shortcuts, light/dark themes, settings.
- Virtualized list, worker-based response parsing, bounded history.
