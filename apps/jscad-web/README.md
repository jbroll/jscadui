# JSCAD web app

This is the JSCAD web application hosted at https://jscad.rkroll.com

How the page, the compute frame, the API and storage fit together:
[docs/architecture.md](docs/architecture.md). Writing models, including
against the deployed OpenSCAD libraries: [docs/user-manual.md](docs/user-manual.md).

If you want to discuss jscad or jscadui, please join us on discord: https://discord.gg/6PB7qZ4HC7

## Running Locally

You must install modules from root of the project because it uses npm workspaces.

After cloning the project, go to the root folder of the checked out jscadui repo. Then install npm dependencies by running:

```
npm i
```

To start the local development server, go to the `apps/jscad-web` directory and run:

```
npm start
```

this will start the dev server without generating jscad docs, which is like ok 99% of time.

to start dev server that also has docs run

```
npm run start:full
```

NOTICE! - there is issue with nodejs 18 on linux `TypeError [ERR_FEATURE_UNAVAILABLE_ON_PLATFORM]: The feature watch recursively ` ... we did not investigate in detail, but using version 21+ should work



## External editor

You can edit your jscad scripts/projects in editor of your own choice and have jscad.app preview result when you save.

Just save your jscad script/project on your drive, and use drag&drop to drop the project folder or single script onto jscad.app. It will check file changes periodicaly and reload changed files.

For projects, drag&drop the folder. jscad.app runs the first of these it finds
(agent-loop's `pickEntry`):

- `package.json` `main` (also as `<main>.js` or `<main>/index.js`)
- index.js
- index.ts
- main.js
- FOLDER_NAME.js
- FOLDER_NAME.ts
- the first `.js` file by name, preferring the top level

jscad.app does not read node_modules for now, but loads dependencies from jsdelivr, and some modules may be bundled with jscad.app to avoid going to jsdelivr. `@jscad/modeling` itself is loaded through the local anchored tree bundles, which wrap the engine's own modeling bundle (`@jscad/modeling-for-anchors`) as deferred nodes and re-export it plus `anchors`.

Change detection needs a Chromium-based browser: it is the only one that lets
a page check a dropped file's contents for changes. Firefox keeps handing
back the file's initial contents even after it changes on disk.

The bundle map lives in [src_frame/frame.js](src_frame/frame.js), not on the
page: a script source inside the compute frame has to come from the frame's
own origin, so the page sends an engine name (`jscad` or `manifold`) with
`jscadInit` and the frame fills in the map from its own `__BUNDLE_BASE__`,
covering `@jscad/modeling`, `@jscad/modeling-for-anchors`,
`@jscad/modeling-for-manifold`, `@jbroll/jscad-anchors`, `@jscad/io`,
`@jscadui/model-tools`, `@jbroll/jscad-fluent`, `@jscad/csg`,
`@jscadui/params-core` and `@jscadui/jscad-text`. Fluent models
(`require('@jbroll/jscad-fluent')`) resolve to the local `bundle.jscad-fluent.js`
build, which re-exports the fluent API over the shared anchored-tree modeling bundle and the
local anchors bundle; params work through the existing `@jscad-params` and
`getParameterDefinitions` paths.

The engine defaults to `manifold`, which renders 780 of the 789 bundled
examples against `jscad`'s 623 and is the one the STL comparison suite checks.
Modeling Engine in the menu switches it, and the choice is remembered.

## Editor and parameters

Running the model — Shift+Enter, a change to a parameter, or a chat build —
rebuilds the parameter tree. Running the same model again keeps the values you
set and the nodes you had open; opening a different model starts from its own
defaults. Reset in the parameter header returns every parameter to its declared
default.

In a project, Save in the parameter header writes the values you changed to
`params.json` beside the project's files, keyed by parameter path, so they sync
and export with the project. Opening the project applies them over the
defaults, skipping any parameter the code no longer declares. Restore puts the
panel back to the saved values; it is disabled until the project has a
`params.json`. Reset leaves the file alone, so Restore still brings the saved
values back. A part file's panel, an example and a dropped file have no Save or
Restore. A `params.json` that is not a JSON object shows a notice, and the
model opens at its defaults.

Ctrl+S saves the open project. A file with a dropped-folder handle is written
back to disk through it; a file in an app-stored project needs no separate save
— the run already stored it — so Ctrl+S does not open a Save As picker. Only a
loose file with no project and no handle asks for a location (where the browser
has the File System Access API).

Dark Mode in the menu switches the theme and is remembered. The error bar has a
dismiss (×) and returns on the next error.

## AI Chat

The app has an agent chat drawer (AI Chat in the menu) layered on the normal editor, viewer and examples. Describe a part, and the browser-local agent loop works on the open project the way a coding agent does, with tools that run in the browser: `list`, `read`, `write`, `edit`, `delete`, `run`, `measure`, `check`, `export`, `view` (offered to vision-capable models only) and `docs` (`packages/agent-loop/src/tools.js`). Every `write` and `edit` saves the file, shows it in the editor and builds the project the way the editor does, answering a build report; `delete` removes a file from the project and its editor buffer, and the deletion is saved, so a reload mid-turn keeps it deleted; `run` tries a snippet without saving it. Model code runs in the sandboxed compute frame below, the same one the editor uses. Provider HTTP goes through the relay at `https://jscad.rkroll.com`, overridable via `localStorage 'jscad-ai.relay'`.

"API Help…" in the menu opens a panel that answers the same lookup as the `docs` tool — a function, class or namespace name, with its signature, options and example — in the API style chosen in the chat settings, with no account or turn (see the [user manual](docs/user-manual.md#api-help)).

While the model works, a status line above the input says what it is doing (`Thinking…`, `Writing…`, `write main.js…`, `Provider busy, retrying (2/4)…`) and for how many seconds, and Send becomes Stop. Stop ends the turn and keeps what the model had written so far, marked `Stopped`. You can type the next message during a turn and send it once the turn ends.

Your messages sit in tinted bubbles on the right; the model's reply is plain text. Reasoning the model streams shows above each step's reply as a collapsed `Thinking… 3s` block that becomes `Thought for 3s` when the step moves on; open it to read the reasoning, live while it streams. It is saved with the conversation but never sent back to the model. Each tool call is one compact row (`write main.js ok`, `measure failed`) that opens to show its input and result; errors show in a red block.

Account setup lives in the drawer above the chat:

- Sign in with Google (session via the API at `/api`).
- Pick the provider (`anthropic` or an OpenAI-compatible `baseUrl`) and model name.
- Pick the API style the model writes in: fluent (`@jbroll/jscad-fluent`) or modeling (`@jscad/modeling`). The choice also sets the style the API Help… panel answers in.
- Save the provider key with a custody mode: `session` (memory only), `device` (this browser), or `synced` (AES-GCM ciphertext only, needs a passphrase to unlock). The key rides the relay request to the provider per chat request; it is never stored server-side, never logged, and never sent into the compute frame.

Tests: `npx vitest run test/aiChat.test.js` for the chat turn, `npx playwright test e2e/ai-chat.spec.js` for the full turn against a stub relay with real local measurements.

## Local model directory

From any model folder: `npm run jscad-chat -- [dir|file] [--port N] [--build|--no-build] [--no-open]` (root) or `node scripts/jscad.mjs` from `apps/jscad-web`. Serves the app on `:7377`, the frame on `:7378`, your folder at `/models/`, a same-origin `/api/relay` so AI Chat works with your own key, and `/api/fetch` so the chat's `webfetch` reads public pages under the production relay's guards. `RELAY_ALLOWLIST` overrides the default allowlist (anthropic, openai, opencode-go, meta) with a JSON `{name: url}` file whose entries are public `https:` URLs without a port, the same rules as the production relay ([server/RELAY.md](server/RELAY.md)).

Given a folder, it opens the file a dropped folder runs (see [External editor](#external-editor)), from the folder's top-level files, with the folder's name as FOLDER_NAME. A folder with no `.js` file and no `package.json` gets a starter `index.js`.

The folder is the open project, listed as the `disk` project in the Projects drawer. The editor shows its files, and the chat's `list`, `read`, `write`, `edit` and `run` work on them. A chat `write` or `edit`, a run from the editor (Shift+Enter) and Ctrl+S write the file back into the folder. `export` writes `<entry name>.<format>` (`main.js` → `main.stl`) at the folder's root and answers its `path`. An edit made outside the app, in another editor or by `git checkout`, reloads: the file list updates, the open file reloads unless you have edits in the buffer you have not run or saved (those stay, with a console warning), and the model rebuilds. The app keeps no version history for the folder; commit it with git. Files git ignores, dot files and `node_modules` stay out of the project, which lists at most 2000 files.

The bundles are built into `build_local/` and reused while the ports and the checkout's source match. A new commit, a checkout or an uncommitted edit rebuilds them on the next launch. `--build` forces a rebuild. `JSCAD_LOCAL_OUT=<name>` builds into `<name>/` instead, so launchers on different ports can run at the same time without rebuilding over each other.

To keep a `jscad-chat` on your PATH that runs the latest `origin/main`, give it its own checkout and mark it:

```sh
git -C ~/src/jscadui worktree add --detach ~/src/jscad-chat-local origin/main
cd ~/src/jscad-chat-local
echo origin/main > .jscad-track
npm run fetch-sources
npm ci
npm run generate-all
npm run build -w @jscadui/openscad
(cd apps/jscad-web && npm link)
```

Each launch then fetches `origin/main`, moves the checkout to it, refreshes dependencies and generated files, and rebuilds the bundles when anything changed. Offline, or with uncommitted changes in that checkout, it says so and launches what it has.

The launcher's relay logs each chat request to `YYYY-MM-DD.jsonl` (UTC date): time, chat id, provider, path, status, the request body without its tool list and with each image replaced by `[image: <type>, <w>x<h>]`, the response and the elapsed time, plus an `error` when the stream broke off (the provider sent nothing for 15 minutes or dropped, or the page closed). Headers, and so API keys, are never written. The log dir is `<jscad-chat-evals clone>/logs` when that repo is cloned at `~/src/jscad-chat-evals` (or `$JSCAD_CHAT_DATA`), else `~/.local/state/jscad-chat/logs` (`$XDG_STATE_HOME` when set). `JSCAD_CHAT_LOG=<dir>` moves the log regardless, `JSCAD_CHAT_LOG=0` turns it off. `npm run read-log -w @jscadui/agent-loop` prints the logged conversations.

## Compute frame

All model code runs in the compute frame — the editor's as well as the
agent's. The frame is a page on its own origin (`https://jscad-run.rkroll.com`,
`http://localhost:5121` in dev) embedded in a hidden
`<iframe sandbox="allow-scripts">`. Without `allow-same-origin` the frame has
an opaque origin, so model code gets no cookies, no IndexedDB and no
same-origin fetch. The page keeps the viewer, the editor and every control. See
[docs/architecture.md](docs/architecture.md) for the boundary and the protocol.

The frame builds into `build/frame/` as part of the normal web build and
deploys to the run host from `deploy-run.conf`. The model engine is built only
there, into `build/frame/assets/`; the app origin ships the viewer bundles and
nothing that can run a model. Its CORS and frame-ancestors
headers are set in `build.js` (dev server), `serve.js` (`npm run serve`) and
`deploy/hooks/apache.configure.post.sh` (the deployed vhost, keyed by
`APP_NAME`). The app origin is baked into the frame's CSP and
`__ALLOWED_ORIGIN__` at build time; `FRAME_APP_ORIGIN` overrides it, and
`FRAME_RUN_ORIGIN` overrides the frame's own. In dev the app serves on
`JSCAD_WEB_PORT` (default 5120) and the frame on the port above it; `--port`
overrides both.

The app origin answers `Access-Control-Allow-Origin: *` on `/examples/` for
the same reason: an example resolves its sibling files over the network from
inside the frame, a cross-origin GET with a `null` origin. A `#url=` model
resolves its siblings against the app origin too — `main.js` passes it as the
base, not the model's own URL — while a demo browser example resolves against
its own directory.

Tests: `npx playwright test e2e/frame.spec.js` covers the sandbox boundary —
wrong-origin senders, storage access, and what authority a model's fetch
carries.

## Storage

Model files are local-first with per-project version history (`src/storage/`).
Every editor compile, and every chat turn that changed files, records a version
row plus file hashes, in both modes. The chat stores each file it writes at
once, and each delete removes it from the backend, so a reload mid-turn keeps
the change; the turn's version is the project as stored when the turn ends,
including any edit you made in the editor meanwhile:

- `local` mode (default) is backed by IndexedDB (`src/storage/idb.js`): the
  Maps are the working copy and every write mirrors into object stores, so
  projects, versions and conversations survive a reload. A browser without
  `indexedDB` (private mode) falls back to in-memory `Map`s for the session.
  Anonymous users are local-only. In that fallback the app asks before a
  reload that could drop local work — the sign-in redirect or closing the
  tab — whenever the session wrote to the local backend (an untouched
  boot-created default alone does not prompt); the confirm covers the
  redirect, so the native prompt is reserved for tab close and manual reload.
- `rowboat` mode stores bytes as blobs through rowboat file routes, with
  projects, files, versions and conversations in rowboat tables compiled from
  `src/storage/schema.js`. Sign-in starts the interval sync loop with a
  short-lived JWT from the app API's `GET /api/sync-token` (15m expiry, served by `server/` in this dir).
  A file whose content is unchanged since its last write is not uploaded
  again: the blob key is the content's SHA-256, and the file row reuses it.
- Mixed projects merge at load time: each manifest path names exactly one
  backend, and unlisted sibling requires resolve local-first, then rowboat.
- Chat conversations are stored in the project's own mode and resume on
  revisit; New chat clears the open project's stored conversation and starts a
  fresh provider session.

Unsaved editor edits are kept per file path: switching files and back keeps
them, and a whole-project replace (project switch, version restore, demo or
remote load, or a chat write) asks Keep edits or Discard first.

`src/storage/manifest.js` is generated from `schema.js`; regenerate with
`node scripts/gen-manifest.js` after editing the schema (a parity test fails
on drift). `main.js` never imports `schema.js`, whose zod types the root
TS 4.9 gate cannot parse (see root `tsconfig.json`).

Tests: `npx vitest run test/storage-` covers the interface contract, the
rowboat backend against a recorded sync transcript, map assembly,
write-through session, sync loop, and manifest parity.

The Projects drawer lists projects across all backends, with per-project
version history (restore appends a new row), a mode toggle labelled
This device or Synced (rowboat needs sign-in; a launcher model directory shows
Folder and cannot be toggled), and a Delete control (a folder-backed project
cannot be deleted). The app opens the most recently updated project on load,
unless a `#/...` route or a launcher `#/models` entry is opening: each loads
its own content and wins over the stored project. A failed rowboat sync shows a
status line with a Retry. Dropping files onto
a project row merges them as a subfolder; dropping onto the page creates a
project. The full-screen drop hint is pointer-transparent, so a drop over a
project row still reaches the row's merge handler. Drawer tabs stack vertically
so the editor, project, and AI panels stay reachable together; the two
right-hand drawers (Projects, AI) open one at a time, and on a phone the open
one hides the model-options menu rather than sitting under it. The editor and
AI drawers are 80vh tall. The chat input stays above the phone bottom toolbar.

Which file runs: the project's entry is `package.json` `main`, else
`index.js`, `index.ts` or `main.js`, else the entry the project declares (a
dropped folder's is named by the rule above). The chat's builds always run
the entry. The viewer shows the file you select in the editor's file list (a
click runs it) or run from the editor (Shift+Enter): the entry shows the
assembly, a file with its own `main` runs that, and a part file shows the
parts its `make<Part>` exports return, side by side along x in their print
orientation, ready to export alone. A file with neither, such as
`lib/dims.js`, leaves the view as it was with a notice. The view stays on the
selected file while the chat writes; the chat still measures and views the
entry. A file with its own `main` that the entry does not require, such as
`bracket/index.js` dropped beside `main.js`, becomes the project's entry, so
the project reopens on it.

## Export

The export dropdown under the parameters writes the model in the chosen format
as `<project name>.<extension>`. **Project (zip)** downloads `<project name>.zip`
holding everything needed to print the open project:

- every project file at its project path, as last run or saved (unsaved editor
  edits are left out, with a notice); STL, TTF and OTF files byte for byte, all
  others as text;
- `params.json`, the parameter values you changed, `{}` when none;
- `stl/<project name>.stl`, the assembly `main()` returns;
- one binary STL per part under `stl/`: the value a `make<Part>` function
  exported by a file the entry requires returns when `main()` calls it directly, before
  `main()` moves or colors it. `makeSideFrame` writes `stl/sideFrame.stl`. A
  part `main()` makes N identical times is one `stl/<part>-x<N>.stl`; different
  outputs of one maker are numbered `-1`, `-2`, … in call order. When two files
  export the same maker name, the file's base name prefixes both
  (`truck-sideFrame.stl`), or its whole path when the base names match too
  (`a-frame-sideFrame.stl`). A part with no 3D solid, such as a 2D profile
  `main()` extrudes, is left out. Makers defined in the entry file itself are
  not captured as separate parts; put parts in their own files.

The assembly and the parts come from one run: with `main.js` (the entry)
selected, the values its parameter panel shows; with any other file selected,
the code's defaults. An example, a URL script or dropped loose files (rather
than a folder) are not a project and answer `open a project to export it`.

## Deployment

Production is Apache (see [architecture](docs/architecture.md#deployment)).
To preview the production build locally run:

```
npm run serve
```

# using url to load external script and CORS

The browser fetches a `#https://…` script directly, so the host serving it must
send CORS headers. There is no proxy fallback. Use HTTPS. Loopback, private and
link-local hosts are refused.

For hostings (that are uaually cheap and abundant) on CPanel adding .htaccess to your folder should work.
```
<IfModule mod_headers.c>
Header set Access-Control-Allow-Origin "*"
Header set Access-Control-Allow-Headers "origin, x-requested-with, content-type"
Header set Access-Control-Allow-Methods "PUT, GET, POST, DELETE, OPTIONS"
</IfModule>
```

If you are using github you should be fine, as gists and github pages have those CORS headers.

# using data url

you can use data url to pack the script into the url

- [example](https://jscad.rkroll.com/#data:application/javascript;base64,bW9kdWxlLmV4cG9ydHM9ZnVuY3Rpb24gbWFpbigpe3JldHVybiByZXF1aXJlKCdAanNjYWQvbW9kZWxpbmcnKS5wcmltaXRpdmVzLnNwaGVyZSh7cmFkaXVzOiA0MH0pfQ==)

*NOTICE: utf8 encoding is assumed when converting bytes to string*

# using data url and gzip

you can also use gzip to minimize the length of the url.

- [example](https://jscad.rkroll.com/#data:application/gzip;base64,H4sICN1FqGUAA3Rlc3QADcrBDkAwDADQu6/YjV3GxUUi8SuLFRXrpl1FIv6dd34xBT3AwZ0TFxkXpblgIhM9UmMfhqJMhuFUZGjqaZfZhzamAAfSWluXGSMWvECc5A3+9LAPqDKYvnvtW33S8ZutYgAAAA==)

*NOTICE: utf8 encoding is assumed when converting bytes to string*

# using github gists to share scripts

- To reference latest version, no commit hash should be in URL:
- max-age=300 for raw gist cannot be lowered
- publish change, wait for 5 minutes before sharing with ppls that gist was changed

