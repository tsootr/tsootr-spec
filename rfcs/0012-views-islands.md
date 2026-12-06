# RFC 0012 — Views & islands

Status: Draft · Spec v0

## Summary
Pages are rendered on the server to plain HTML. The interactive parts are **islands**: Vue components hydrated
in the browser, each on its own, when a condition is met. A page without islands ships no JavaScript.

The browser side is the same in every kit: islands are Vue single-file components (`.vue`), and one client bundle
hydrates them. This RFC fixes what passes between the server and that bundle: the island markup, the props
encoding, the page data and the asset manifest. So any kit's server can render pages whose islands work, whatever
template engine it uses for the page itself.

```
handler ── ctx.render(Page, props) ──► server renders the page to HTML (never hydrated)
                                        └── <TripForm hydrate="visible" …/> → HTML + props JSON + island marker
browser ─────────────────────────────► the client bundle mounts each island when its condition is met
```

## 1. Layout (normative)
Two module roles, added to RFC 0002:

| Role | Holds |
|---|---|
| `views/` | Pages: rendered on the server only, never hydrated. Server-side data (rows, the request) is allowed. |
| `components/` | Reusable components. Used statically, or as an island where used with `hydrate`. Always `.vue`. |

And one app-level folder, `ui/`, for what belongs to no module:

```
ui/
├── layouts/          # page shells (<html>, <head>, header, footer)
├── components/       # app-wide components (site header, buttons…)
├── errors/           # error pages: <status>.<ext>, 4xx.<ext>, 5xx.<ext>
├── styles/           # global styles (app.scss)
└── client.ts         # the browser entry: mounts the islands
```

File names are kebab-case. The browser entry is TypeScript in every kit: it is built by the kit's asset build
(§6), not run by the server.

## 2. Island ids (normative)
An island's id names its component file, without the extension:

| Component | Id |
|---|---|
| `modules/bookings/components/trip-form.vue` | `bookings/trip-form` |
| `ui/components/site-header.vue` | `ui/site-header` |
| a component file `<path>.vue` of package `<pkg>` | `pkg:<pkg>/<path>` |

The module name `ui` is therefore reserved.

## 3. Island markup (normative)
```html
<tsootr-island data-island="bookings/trip-form" data-hydrate="visible"
               data-props="{&quot;circuitId&quot;:&quot;0193…&quot;,&quot;groupSize&quot;:2}">
  …the component's server-rendered HTML…
</tsootr-island>
```
- `data-hydrate` is `load` (as soon as the page loads), `idle` (when the browser is idle, at the latest after 2 s),
  `visible` (when the island scrolls into view) or `media:<query>` (when the media query matches). `hydrate="none"`
  renders the component as plain HTML, with no marker.
- `data-props` is the props object (§4), HTML-attribute-escaped.
- `data-ssr="false"`: the content is a fallback, not the component's HTML. The client mounts the component in its
  place instead of hydrating it. For widgets that only make sense in a browser, such as a map.
- An island takes props only, no slots: slot content does not survive hydration. A kit MUST reject a slot passed
  to an island, at build time or in development.
- A page with islands MUST include `<style>tsootr-island{display:contents}</style>`, so the marker does not affect
  layout. HTML parsers move unknown elements out of tables, so an island cannot sit directly in `<table>`, `<tbody>`
  or `<tr>`: make the whole table the island.
- Each island is its own Vue app. Islands share state through a store, never through provide/inject.

## 4. Props (normative)
Props cross the network as one JSON object:
- 64-bit integers (`bigint`, `i64`) → decimal strings. Timestamps and dates → RFC 3339 strings.
- Functions, class instances other than these, and circular data are not allowed. A kit SHOULD warn in development.
- Prop names are written as the component declares them (they are Vue props, so camelCase), unlike the snake_case
  wire formats of the other RFCs.

## 5. Page data (normative)
A page with islands carries, once, what they need:

```html
<script type="application/json" id="tsootr-data">{"locale":"fr","chain":["fr","en"],"messages":{…},
  "routes":{"bookings.show":{"path":"/bookings/:id"}},"app_url":"https://example.test","timezone":"Africa/Nairobi",
  "islands":{"bookings/trip-form":"/build/islands/trip-form-3f2a.js"},"shared":{…}}</script>
```

| Field | |
|---|---|
| `locale`, `chain` | The page's locale, and the locales tried in turn for a message (RFC 0011) |
| `messages` | The messages of the namespaces the page's islands declared, by full key |
| `routes` | Named routes the islands may build URLs for: `{path, domain?}`, parameters as `:name` |
| `app_url` | Optional: the base for absolute URLs |
| `timezone` | Optional: the app's time zone (IANA). Islands show instants in it, as the server does, so the HTML they hydrate matches. Absent means UTC |
| `islands` | Island id → URL of its chunk, for the islands on this page |
| `shared` | Optional: data the app shares with every page. Never secrets |

`<` inside the JSON MUST be written `<`. Pages without islands omit the script.

## 6. Assets (normative)
`tsootr build` writes the browser assets to `public/build/`, with content hashes in the file names, and the manifest
`public/build/manifest.json`:

```json
{
  "entries": { "client": { "js": "/build/client-8c1d.js", "css": ["/build/client-77a0.css"] } },
  "islands": { "bookings/trip-form": "/build/islands/trip-form-3f2a.js" }
}
```

The layout links the entry's CSS on every page. It links the entry's JS, the page data and a `modulepreload` for each
island chunk only when the page has islands. `tsootr dev` keeps the manifest current. The server reads the manifest;
it never builds.

## 7. Forms and requests from islands (normative)
- A page with a session carries `<meta name="csrf-token" content="…">`. Island requests send it as `X-CSRF-Token`,
  with `Accept: application/json` and `X-Tsootr-Request: 1`.
- A validation error answers `422` problem+json with the field errors (RFC 0008). A plain HTML form gets a redirect
  back with the errors and old input instead.
- A redirect answering an `X-Tsootr-Request` is `204` with `X-Tsootr-Redirect: <url>`, because `fetch` cannot read a
  3xx. The client then navigates there.
- Live validation: `X-Tsootr-Validate: <field,field|*>` runs the route's authorization and validation for those fields
  only, never the handler: `204` when valid, `422` otherwise.

So the same handler serves a plain form (which works before hydration and without JavaScript) and an island.

## 8. Static build (normative)
`tsootr build --static` (RFC 0009) builds the assets (§6), then renders the app to files for a static host:
- **Pages:** rendering starts from every `GET` route with no parameter and no domain, and from the paths the app
  lists. It leaves out internal routes (paths starting with `/_`), the health probes (RFC 0001), and the routes an
  app marks as not static (an API, for instance). It then follows every `href` and `src`
  that stays on the site (the host of the app URL, RFC 0003). The kit renders each page through its HTTP kernel, with
  `Accept: text/html` and the header `x-tsootr-static: 1`; it starts no server.
- **Files:**
  - `public/` is copied as is, and a path that names one of its files is not rendered.
  - A `200` HTML response goes to `<path>/index.html` (`/` → `index.html`), or to `<path>` when the path ends in
    `.html`.
  - Any other `200` response goes to `<path>` (`/sitemap.xml`).
  - A redirect becomes an HTML page that goes on at once (`<meta http-equiv="refresh">` and `rel="canonical"`). The
    kit follows its target.
  - The app's 404 page goes to `404.html`.
- **Broken links:** any other status is a broken link. The build lists each one with the page that links to it,
  and fails with exit code 1 (RFC 0009).
- **Output:** the folder is `dist/` by default (`--out`). It is emptied first, so it must be a folder inside the app
  other than its sources (`public/`, `modules/`, `ui/`, `config/`, `lang/`).

Islands work on a static site as on a server. Anything that needs a request at run time does not: forms that post,
sessions, and pages that change per visitor.

## Per-language notes
| | TS | Rust | Python | Go |
|---|---|---|---|---|
| Page templates | Vue SFC (`views/*.vue`), rendered with `vue/server-renderer` | askama/minijinja | Jinja | `html/template`, templ |
| Server-rendered islands | yes (same renderer) | `data-ssr="false"`, or a Bun sidecar | same as Rust | same as Rust |
| Asset build | `Bun.build` with the kit's Vue and SCSS plugins | runs the TS kit's builder (`bunx @tsootr/vue build`) | same | same |

A kit whose server cannot run Vue still serves islands: it renders the fallback (`data-ssr="false"`) and links the
same bundle.

## Conformance
- `views.island_markup`: `GET /_conformance/island` returns a page with one island. Its marker, props JSON and page
  data have the shapes above, and the island's chunk URL is in the manifest.
- `views.no_islands`: `GET /_conformance/static` returns a page with no `<script>` element.
- `views.redirect`: a form POST with `X-Tsootr-Request: 1` that redirects answers `204` with `X-Tsootr-Redirect`.
