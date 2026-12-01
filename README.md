# Furniture Sourcing MCP

A remote MCP server that lets an AI assistant help someone furnish a room from start to finish: turn a
client brief into a shortlist, search a catalog by exact dimensions, compare, save and swap pieces in
projects, and total up a room.

It is a working demo on a **mock catalog**: about 500 pieces from 60 sellers and 110 makers, all
fictional. Nothing here is for sale.

| | |
|---|---|
| MCP server | `https://furniture-mcp.avakode-dev.workers.dev/mcp` |
| Landing page | <https://furniture-mcp.avakode-dev.workers.dev/> |
| Mock platform API | <https://furniture-catalog-api.avakode-dev.workers.dev/> ([OpenAPI](https://furniture-catalog-api.avakode-dev.workers.dev/openapi.json)) |

## Try it

**Claude** (web or desktop): Plugins → Connectors → Add custom connector (Settings → Connectors opens the
same page), paste the MCP server URL, then sign in on the page that opens. **ChatGPT**: Plugins → Add → Add custom MCP server, enter the same URL with OAuth, then Connect and sign in (the path on 1 December 2026). **MCP Inspector**: `npx @modelcontextprotocol/inspector`, add the URL as a Streamable HTTP
server; its Apps tab renders the widgets.

Sign-in asks for a role and a display name, no password. Every sign-in gets its own private sandbox
account, seeded for the role: an interior designer with two client projects, a gallery salesperson who
owns one gallery's listings, or a homeowner with one room started.

Things to ask:

- Find me a walnut sideboard under 180 cm wide for under $4,000.
- Same, but it has to be in stock and no wider than 160 cm. What do I gain if the client stretches the budget?
- Furnish a 5.2 × 3.8 m living room for a young couple: warm, minimal, lots of wood, $12,000.
- Compare the first three and save the best one to the Hale residence, dining room.
- Swap the coffee table in the Hale living room for something in travertine under $1,500.
- What does the Hale residence come to in GBP, and what is left of the budget?

## What it looks like

### In Claude

The live server added as a custom connector on claude.ai. The walnut sideboard request: Claude makes one
`search_pieces` call, the carousel opens next to the chat, and two pieces are compared inside the widget:

![Claude chat with the search carousel and a comparison](docs/screenshots/claude-search-compare.jpg)

"Show me the Hale residence project": the project board, and Claude's reading of it:

![Claude chat with the project board](docs/screenshots/claude-project-board.jpg)

### In ChatGPT

The same server added as a custom MCP server on chatgpt.com. The walnut sideboard request: one
`search_pieces` call, the carousel inline in the chat, and a short answer under it:

![ChatGPT chat with the search carousel](docs/screenshots/chatgpt-search.jpg)

"Show me the Hale residence project":

![ChatGPT chat with the project board](docs/screenshots/chatgpt-project-board.jpg)

### In the MCP Inspector

Screenshots from the MCP Inspector (2.17) connected to the live server after the OAuth sign-in.

The walnut sideboard request, answered by `search_pieces` and rendered as the shortlist widget:

![Search results as a carousel of cards](docs/screenshots/search-carousel.jpg)

Two pieces ticked and compared inside the widget, one saved to a project:

![Comparison table inside the widget](docs/screenshots/compare.jpg)

A room brief turned into options per slot by `shortlist_for_brief`:

![Shortlist for a living room brief](docs/screenshots/brief-shortlist.jpg)

The project board on `get_project`, with rooms, subtotals and the budget:

![Project board with two rooms](docs/screenshots/project-board.jpg)

The sign-in page:

![Consent page with three roles](docs/screenshots/sign-in.jpg)

## What testing in Claude changed

The first run inside Claude (1 December 2026) worked end to end: Claude registered through its client ID
metadata document, the consent page named it, both widgets rendered in the chat and in the side panel, and
Compare, Save to project and the board's quantity controls reached the server through the host. Claude
answered the sideboard request with a single `search_pieces` call: category, material, a width limit with
its unit and a price limit with its currency.

It also showed four things to fix, all fixed the same day:

- **Claude repeated the widget.** Under the carousel it wrote all eight cards again as a table, and under
  the project board every item again. The server is stateless and cannot see whether the host renders MCP
  Apps, so results of tools that have a widget now end with a conditional note: if the cards are on screen,
  do not list them again, say what stands out. After the change Claude named three pieces worth a look and
  the caveats on the rest; on the board it gave the budget and pointed out that two sideboards were saved
  for the same room.
- **An extra call before answering.** The description of `get_piece_details` said to use it "before
  recommending or quoting a piece", and Claude did, for five pieces. The descriptions now say what search
  cards already carry and what details add. Claude still looks up its strongest candidates, but now says
  why (condition and shipping) and uses both in the answer.
- **Layout shift in the carousel.** Opening "Save to project" on one card made the row taller and pushed
  the buttons of every other card down. The panel now floats over the bottom of its own card.
- **Small things.** A heading that read "8 Of 8", and a compare bar that was visible with nothing ticked.

## What testing in ChatGPT changed

The same day the server went into ChatGPT as a custom MCP server. ChatGPT registered through its client ID
metadata document and asked for the three scopes with PKCE; after the consent page both widgets rendered
inline in the chat. Compare, Save to project and the board's quantity buttons reached the server through the
host with the plugin's default permission setting, and the widget's model-context update appeared as a
context chip in the message box. The sideboard request was again a single `search_pieces` call.

Three things to fix, all fixed the same day:

- **The frame was cut short.** The carousel lost its bottom 38 px and the board 24 px: cards without their
  lower edge and a second scrollbar inside the widget. Logging the frame height from the page showed the
  right number first (495 px, what the MCP Apps SDK reports from the `html` element) and a smaller one about
  two seconds later (457 px). The smaller one matched the height of the widget's root element: the document
  minus the padding I had put on `body` and a margin that collapsed out of the root. Outer padding now sits on
  the root element, which keeps its children's margins inside, so every way of measuring the widget gives the
  same height. Claude showed the widgets in full before and after.
- **ChatGPT repeated the widget in its own way.** Under the carousel: a table of all eight pieces and a bar
  chart of prices. Under the board: tables of every item. The note at the end of the tool text, which was
  enough for Claude, did not change that. What did: one line about display in the server instructions (inside
  the first 512 characters, where OpenAI's guide says the key points belong) and `openai/widgetDescription`
  on each widget resource, the text ChatGPT hands the model when the widget loads. Now it names three pieces
  with reasons under the carousel. For the board the first wording still produced a summary card with the
  same totals as the board's header; the second says where the budget stands and what to check next, in two
  short paragraphs.
- **Widget addresses now carry a hash of the build.** OpenAI's guide asks for a new resource identifier
  whenever a widget's HTML, JavaScript or CSS changes, because a host may keep a copy. The address is
  `ui://furniture/shortlist-<hash>.html` and changes with every build of the widget. Addresses from earlier
  builds still return the current widget, so a host that listed the tools before a deploy does not get an
  error.

One thing to know when testing: after a change on the server, ChatGPT keeps the tool list it loaded when the
plugin was created until "Refresh tools" is pressed in the plugin's settings.

## How it is put together

```
AI assistant ──MCP (Streamable HTTP, OAuth 2.1)──▶ mcp-server ──service binding──▶ catalog-api
                                                   tools, widgets, sign-in          mock platform: REST, data, projects
```

Two Cloudflare Workers in TypeScript.

- [`services/catalog-api`](services/catalog-api) stands in for the real platform and is deployed as its
  own service with a plain REST API: search with filters and cursors, pieces, sellers, accounts,
  projects with idempotent writes, `problem+json` errors, an OpenAPI document. Accounts and projects live
  in a SQLite-backed Durable Object per user. The catalog comes from a seeded generator, so it is
  reproducible; product images are SVG drawings made from each piece's real proportions and materials.
- [`services/mcp-server`](services/mcp-server) is the MCP server. It holds no catalog data. One module,
  [`catalog-client.ts`](services/mcp-server/src/catalog-client.ts), knows the REST API; replacing the
  mock with a real backend means replacing that module.
- [`packages/contract`](packages/contract/src/index.ts) holds the REST types both services import.

The full design, including every tool's inputs and outputs, is in [`docs/design.md`](docs/design.md).

## Tools

Nine tools, shaped around what a designer is trying to get done rather than one tool per endpoint.

| Tool | What it is for |
|---|---|
| `search_pieces` | One kind of piece with exact limits: category, materials, size per axis, price, period, maker, place, availability |
| `shortlist_for_brief` | A room brief (style, size, budget) turned into options per slot that fit the room and the money |
| `get_piece_details` | Full specs and all images for 1–5 pieces |
| `compare_pieces` | 2–4 pieces side by side, with the differences spelled out and an optional fit check |
| `list_projects` | The account and its projects with counts and totals |
| `get_project` | One project by room, with subtotals, budget and availability warnings |
| `save_to_project` | Save pieces to a project or wishlist; safe to retry |
| `edit_project` | Swap, remove, move, re-quantify, rename, set budget; all or nothing |
| `get_cost_summary` | Cost of a room, a project or any list, in a chosen currency, against a budget |

Decisions behind them:

- **One call for one intent.** "A walnut sideboard under 180 cm for under $4,000" is a single
  `search_pieces` call with nested size limits and a unit, not a chain of small lookups.
- **Near misses.** When fewer than three pieces match, the answer says what relaxing one limit would
  add ("width up to 180 cm (+20): +3", "budget up to $4,050 (+15%): +2", "also oak or teak: +1"), each
  with an example. The assistant can offer the trade-off in the same turn.
- **Answers sized for a context window.** Eight compact cards by default, twenty at most, a total and a
  cursor. Long descriptions only in `get_piece_details`. Every tool returns a short readable text and
  structured content that matches its output schema.
- **Errors that say what to do.** Unknown values come back with the closest valid ones and the next call
  to make; an unknown project name lists the projects that exist.
- **Units and money are explicit.** Inputs take a unit; answers always carry centimetres and inches.
  Totals show the listing price and USD. Price-on-request pieces are listed apart, never dropped.
- **Writes are safe to repeat.** Saving the same piece to the same room updates the item. `edit_project`
  validates every operation before applying any.
- **The tool layer is portable.** Tools are plain definition objects (name, schemas, annotations,
  handler) under [`src/tools`](services/mcp-server/src/tools); one thin adapter registers them with the
  MCP SDK. Moving to another MCP framework means rewriting the adapter.

## Sign-in

OAuth 2.1 authorization code flow with PKCE (S256 only), dynamic client registration and client ID
metadata documents, protected-resource and authorization-server metadata on the well-known paths,
refresh tokens. Scopes: `catalog:read`, `projects:read`, `projects:write`; each tool checks what it
needs. The consent page shows who is asking and where the user returns, and is protected against
cross-site requests and framing. In the demo it creates a sandbox account; with a real platform this
page hands over to the platform's own login.

## Widgets

Two MCP Apps views render in hosts that support them:

- **Shortlist carousel** on `search_pieces` and `shortlist_for_brief`: cards with image, maker,
  dimensions, price and availability, with "Save to project" and "Compare".
- **Project board** on `get_project`: rooms as columns, subtotals, a budget bar, quantity and remove
  controls.

Hosts without MCP Apps get the same information as text and structured content.

Each widget's address carries a hash of its build, and all outer spacing sits inside the widget's root
element; both come from testing in ChatGPT, described above.

Both widgets call tools through the host: saving, comparing and changing quantities go through
`save_to_project`, `compare_pieces` and `edit_project`, so the assistant and the widget see the same
state.

## Limits on the public demo

Sign-in and client registration are rate limited per address and in total, and the demo creates at most
400 sandbox accounts a day. A sandbox that is not used for 30 days is deleted.

## Run it locally

Node 22 or newer.

```bash
npm run setup                 # installs both services
cp services/catalog-api/.dev.vars.example services/catalog-api/.dev.vars
cp services/mcp-server/.dev.vars.example  services/mcp-server/.dev.vars   # same INTERNAL_KEY in both

npm run dev:catalog           # http://localhost:8787
npm run dev:mcp               # http://localhost:8788  (MCP at /mcp)

npm test                      # unit and integration tests of both services
npm --prefix services/mcp-server run e2e   # scripted client: discovery, registration, consent, tokens, every tool
```

`npm run generate` rebuilds the catalog from its seed.

## What is real and what is mocked

Real: the MCP server, the OAuth flow, tool contracts, pagination, error handling, idempotent writes, the
widgets. Mocked: the catalog content, the images, the user directory (sign-in without passwords),
currency rates (static).

## Licence

MIT
