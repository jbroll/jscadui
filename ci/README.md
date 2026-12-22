# CI

Two ways to run the OpenSCAD comparison suite on the GPU host. Both end up in
the simple-ci queue (`ci/gpu-test`).

Pull requests are the CI channel **only for cloud sessions** that cannot
reach simple-ci. Local terminal sessions verify with `sci push jscadui/test`
(or `npm test`) and merge fast-forward into `main`, never through GitHub.

| | simple-ci (`sci push jscadui/test`) | gpu-poll (`ci/gpu-poll.mjs`) |
|---|---|---|
| Source tree | rsync of your working tree, including uncommitted changes and generated examples | clean checkout of a PR's head commit, built by the server from `~/ci-workspace/jscadui` |
| Triggered by | you, from the dev machine | opening or pushing to a PR on GitHub; `/gpu-retest` comment |
| Results | streamed to your terminal | `openscad-gpu` commit status + a PR comment with the log tail |
| Host needs | simple-ci | simple-ci + a GitHub token for the poller |

## Bootstrap steps (`ci/lib/bootstrap.sh`)

Every entry that brings a checkout's gitignored state up to date names its
steps to one helper, so each step has one definition. The helper runs them in
a fixed order whatever order they are named in, and stops at the first
failure with its status.

```bash
ci/lib/bootstrap.sh [--root DIR] [--dry-run] STEP...
. ci/lib/bootstrap.sh; bootstrap [--root DIR] [--dry-run] STEP...
```

| Step | Command (from `--root`, default the helper's own checkout) |
|---|---|
| `sources` | `node scripts/fetch-sources.js` (`file:` deps resolve into `.deps-cache`, so it runs before any install) |
| `install` | `npm install --no-audit --no-fund --allow-remote=all --allow-git=all` |
| `ci` | `npm ci --allow-remote=all --allow-git=all`, in place of `install` |
| `deps` | `node scripts/fetch-deps.js --if-missing` |
| `grids` | `node packages/openscad/bin/generate-all-files.js --no-rename` |
| `examples` | `npm run sync-examples` in `apps/jscad-web` |
| `openscad` | `npm run build` in `packages/openscad` |
| `workspace` | `npm run build -- --continue`; a failure is printed, not fatal |
| `app` | `npm run build` in `apps/jscad-web` |

| Caller | Steps | Then, on its own |
|---|---|---|
| `ci/test` | `sources install deps` | fonts, `test:local` |
| `ci/web` | `sources install deps grids workspace` | vitest, server install, playwright |
| `ci/render` (and `render-grids`, `render-jscad`) | `sources install deps grids workspace`, then `app` | checks `packages/openscad/esm` between the two; exits 2 if either fails |
| `ci/eval` | `sources install workspace` | sandbox check, eval lanes |
| `ci/parts` | `sources install deps` | `@jscadui/openscad` build, playwright chromium, `check.js --all --write`, `render.js --all` |
| `apps/jscad-web/deploy-full.sh` | `sources install deps grids app` | deploy stages |
| `scripts/setup-worktree.sh` | `--root <worktree> deps grids examples openscad app` | `node_modules`/`.deps-cache` links and the pin-drift check, before the steps |
| `.claude/hooks/session-start.sh` | `sources install deps openscad` | OpenSCAD AppImage and libraries |
| `npm run setup` | `sources install deps` | |
| `npm run generate-all` | `deps grids examples` | |
| `apps/jscad-web/scripts/local/track.js` | `sources [ci] deps grids examples openscad`, `ci` only when a `package.json` or the lockfile changed | runs the moved checkout's own helper |

The npm scripts call the helper rather than the other way round: callers need
different subsets, which one npm script per subset would not express.

Two host details carry the entries:

- npm 12.2.0 (Void) ships `allow-remote` and `allow-git` defaulting to `none`,
  so every install passes `--allow-remote=all --allow-git=all`: `bootstrap` for
  its `install`/`ci` steps, and the entries that install directly — `ci/grader-validate`,
  `ci/regrade`, `ci/eval-complex`, and the `ci/web` server install. The workspace
  needs a registry transitive (`@jscad/modeling`) and `openscad-parser`, a
  `git+https` dependency of `packages/openscad`.
- `apps/jscad-web/build.js` generates API docs from a sibling `OpenJSCAD.org`
  checkout, which the CI host lacks, so `ci/web` and `ci/render` set
  `JSCAD_SKIP_DOCS=1` (turbo forwards it to the `build` task). `jscad-web` also
  depends on the `rowboat` repo by `file:../../../rowboat/...`, linked as a
  sibling through `CI_DEPS="rowboat"` in `ci/simple-ci.conf`.

## Parts catalog (`ci/parts`)

`sci push jscadui/parts` checks every `packages/parts/catalog/` record against
its standard dimensions and renders its thumbnail
(`packages/parts/docs/user-manual.md`, "Admission"). It runs the checks first and stops if any
record fails, so a failed job leaves `derived.json` but no thumbnails. Fetch
the results from the job's worktree:

```sh
sci artifact JOB packages/parts/derived.json
sci artifact JOB packages/parts/thumbs/nopscadlib/nut.png
```

## Live model eval (`ci/eval`)

`sci push jscadui/eval` runs the agent-loop eval suite (`packages/agent-loop/eval/`)
against live models on the CI host, one process per model in `ci/eval.conf`'s
`EVAL_MODELS` × API style in `EVAL_APIS` (`fluent modeling`) pair. Every pair
is its own lane, all running concurrently, so at most (models × APIs) ×
`EVAL_CONCURRENCY` conversations run at once (40 with the shipped conf: 4
models × 2 APIs × 5. Each sandbox is capped at 2G but typically uses far
less; the host has 43G available). A job must finish inside the CI host's
`CI_JOB_TIMEOUT`, set to 7200 (2 hours) in `/etc/ci-server/env.sh` because
`EVAL_FIXTURES=all` runs past an hour. Each model and style writes its own result file, named with both. The
default suite, the ungrouped fixtures plus the `harder` group, is 14
fixtures under fluent and 13 under modeling (`fluent-chain` is fluent-only),
so at 3 runs and 4 models a job is (14 + 13) × 3 × 4 = 324 conversations;
running every model × API pair
concurrently instead of one model's styles after another roughly halves the
wall time per model. Edit the conf file in the working tree before pushing —
`sci push` carries no arguments of its own, so the conf file is the only
knob: `EVAL_MODELS` (space-separated `provider:model` pairs), `EVAL_APIS`,
`EVAL_FIXTURES`, `EVAL_RUNS`, `EVAL_CONCURRENCY`.

Provider keys come from `keys.json` (`{ "<provider>": "<key>" }`) in the folder
simple-ci names in `CI_JOB_SECRETS`, which only the jobs that need it receive.
On the host, place it once per script, by hand and mode 600, at
`/data/ci/job-secrets/jscadui.<script>/keys.json`. Without `CI_JOB_SECRETS` the
scripts read `$JSCAD_CHAT_KEYS`, then the job user's
`$HOME/.config/jscad-chat/keys.json`.
A model whose provider has no key there fails on its own, without blocking
the others.

Results land in the job's worktree at `eval-results/`: `index.txt` lists the
result files and is rewritten after every lane finishes (not only at the
end), so a killed job still leaves an index of whatever completed.
`eval-live.log` holds the live conversation log. Both are readable with `sci
artifact JOB PATH` while the job runs; `sci log JOB` streams the job's own
stdout, which carries each model's summary tables and speed line. Fetch the
result files into the local evals data dir with:

```bash
node packages/agent-loop/eval/fetch-ci-results.js JOB-ID
```

It reads `eval-results/index.txt` via `sci artifact`, then copies each listed
file into `$JSCAD_CHAT_DATA/results` (default `~/src/jscad-chat-evals/results`),
skipping any file already there. `SCI` overrides the `sci` binary path
(default: beside this checkout, `../simple-ci/sci`). If a job left no
`index.txt` (killed before its first lane finished), it falls back to a
directory listing over `sci artifact`; `sci artifact` only ever serves a
single file, so that fails too, and the script instead prints an `scp`
command built from `sci path JOB-ID`'s worktree path for you to run by hand.

For a complex pass it also copies each run's renders (`<file
stem>.renders/<fixture>-<run>/<view>.png`, listed in the file's `render.views`)
and checks each against its `sha256`; one that does not match is reported, not
written, and needs `scp`. It then removes other `*.renders` directories from
the results dir, since the evals repo keeps only the newest complex pass's
renders (git history keeps the older ones): commit the removal with the new
pass.

Renders are fetched byte for byte through `sci artifact` and checked against
each render's `sha256`.

The job exits non-zero only when a model's eval process failed outright (a
crash, or a missing/unset key) — provider errors inside individual runs are
recorded in the result file, not job failures. A failed lane does not stop
any other model × API lane.

### Host setup for `ci/eval`

Model code from the models runs only in a crt container with no network, no
home directory, no provider key and a 2G memory limit
(`packages/agent-loop/docs/architecture.md`, Sandbox). The job runs
`scripts/eval-sandbox-setup.sh --check` after the build and fails before any
provider call when crt, the rootfs, its stored config or cgroup delegation is
missing. The host uses the `/data/crt`
layout: `/data/crt/bin/crt`, `/usr/local/bin/crt` symlinked to it, and a
per-user home at `/data/crt/home/<user>`. Once, as root:

1. Install crt and delegate the `s-ci` job user's cgroup:
   ```sh
   sudo crt install
   sudo crt setup s-ci
   ```
2. Check the install and cgroup delegation:
   ```sh
   crt doctor --limits
   ```
3. Start the CI server itself under crt's cgroup so the memory limits it
   delegates apply to the server's children (its runit `run` script):
   ```sh
   exec /usr/local/bin/crt cgroup-exec s-ci --leaf ci-server -- chpst -u s-ci ...
   ```
4. As `s-ci`, create the rootfs (`ci/jscad-eval.crt`: Void, `nodejs`) and
   check that an executor starts in it and that the memory limit is in force
   inside it. `CRT_HOME` resolves on its own ($CRT_HOME, else
   `/data/crt/home/s-ci`, else `/home/crt`), so it needs no override on this
   layout:
   ```sh
   scripts/eval-sandbox-setup.sh
   ```

`scripts/eval-sandbox-setup.sh --check` repeats the check at any time; it
prints `eval sandbox: ready` or what is missing. The rootfs is part of the
trusted base: never run it writable or install into it (crt then refuses its
hardened runs). Its stored config must equal `ci/jscad-eval.crt`, so a change
to that file, like any change or upgrade, means `crt rm jscad-eval` and
running `scripts/eval-sandbox-setup.sh` again.

Each executor holds up to 2G. `ci/eval` passes the lane count (models × APIs)
as `EVAL_PROCESSES`, and each `run-eval` lowers its `EVAL_CONCURRENCY` so that
lanes × concurrency × 2G fits in three quarters of the host's memory.

## Synthetic sessions (`ci/synth`)

`sci push jscadui/synth` runs a batch of synthetic chat sessions
(`apps/jscad-web/synth/run-batch.mjs`, `npm run synth`) through the real app:
one lane per builder model, each with its own launcher, Chromium and ports
`SYNTH_PORT + 10*i` and `+1` (`SYNTH_PORT` 5170 by default). The job refuses
to start when anything serves one of its own lanes' ports. Lanes build their
own bundle, so no separate web build runs.

Settings are in `ci/synth.conf` (`SYNTH_BUILDERS`, `SYNTH_SCENARIOS`,
`SYNTH_RUNS`, `SYNTH_DEADLINE_S`, `SYNTH_PORT`); `sci push` runs the working
tree as-is, so edit the file before pushing and restore it afterwards.

A slow free model can take 15 to 40 minutes a session (longcat and minimax
did, before opencode-go retired them), so a job with one lane per builder
reaches only a few of its scenarios before the 7200 s job timeout. To give each builder, or each share of the scenarios, its own
timeout, push one job each with its own `SYNTH_BUILDERS`, `SYNTH_SCENARIOS`
and a `SYNTH_PORT` range that does not overlap (5170, 5200, 5230, ...); jobs
run side by side and each writes its own batch. The `opencode-go` key
comes from the same place as for `ci/eval`; the job fails before any model call when it is missing.

The batch lands in the job's `synth-results/<batch>/`, with the batch id in
`synth-results/latest`. Fetch it into the local chat log dir
(`<log dir>/synthetic/<batch>/`) with:

```bash
npm run synth:fetch -w @jscadui/agent-loop -- JOB-ID
npm run read-log -w @jscadui/agent-loop -- --batch <batch>
```

## Complex eval (`ci/eval-complex`)

`sci push jscadui/eval-complex` runs the complex fixtures
(`packages/agent-loop/docs/user-manual.md`, Complex fixtures) as their own job,
never with `ci/eval`. It checks the describer install
(`scripts/describer-setup.sh --check`) and installs Playwright's chromium
before any provider call, runs `ci/eval` with `EVAL_CONF=ci/eval-complex.conf`
(the same variables as `ci/eval.conf`, `EVAL_FIXTURES="complex"`), then
`npm run describe` once over every `*-complex-*.json` in `eval-results/`, then
`npm run judge` over the same files. `npm run describe` exits 1 when views
failed to describe (those runs wait for the next describe; the judge still
runs on the rest) and 2 when it stopped: the GPU had less than 11,800 MiB
free after Ollama unloads (chatterbox-tts holds 3.5 GB while it runs: `sudo
sv down chatterbox-tts`, then `sudo sv up chatterbox-tts` after), the
describer did not start or died, or it tried an outside connection. After a 2
the job does not run the judge; run `npm run describe` and `npm run judge` on
the job's files in its worktree (`sci path JOB`) to finish them once the
cause is dealt with. The job exits non-zero when a lane, the describer or the
judge failed. The renders sit beside the result files in
`eval-results/<file stem>.renders/`, and `fetch-ci-results.js` copies them
with the files.

Fetch a complex pass's results and renders only after the whole job has
ended: describe and judge both run inside it, and a copy pulled while either
is still running is not a finished pass, which a later fetch does not
refresh (`fetch-ci-results.js` skips a file already present). The job's
worktree, and its artifacts, are removed `CI_WORKTREE_TTL` after it ends
(3600 s on gpu); a failed job is kept longer (`CI_FAILED_WORKTREE_TTL`). Fetch
within that window.

## Describer

The complex eval describes renders with Moondream 3.1 9B A2B
(`moondream/moondream3.1-9B-A2B`, the 10.5 GB fp8 build) through Photon,
`moondream==2.6.1` and `kestrel==0.9.1` pinned in a venv. It needs the whole
12 GB card (peak 11.7 GB). Once, as a user who can write `/data`:

```sh
scripts/describer-setup.sh
```

makes `DESCRIBER_HOME` (default `/data/moondream3`: `venv/`, `hf/`), installs
the pinned packages and fetches the model and its tokenizer
(`moondream/starmie-v1`). The CI job user must be able to read it.
`scripts/describer-setup.sh --check` repeats the check without changing
anything and prints `describer: ready` or what is missing: the venv, a pin,
CUDA in torch, the weights, `nvidia-smi`. If pip picks a torch without CUDA,
install the CUDA build into the venv by hand.

## JSCAD examples (`ci/jscad-examples`)

`sci push jscadui/jscad-examples` runs the native JSCAD corpus check without
STL comparison, browser, or renders: the lib-root prefix unit tests, the
`include()` inlining tests, then `examples.test.js` (every `.example.js` and
V1 `.jscad`, minus `skip.txt`, on both engines). The fetched suites regenerate
on the host from `scripts/deps/manifest.json`; their `skip.txt` control files
transfer via explicit `ci/simple-ci.conf` includes (rsync first-match beats
gitignore negations). Keep `CI_RSYNC_ARGS` flags-only: `#` comments inside the
quotes become rsync source args and break the push.

## Grader validation (`ci/grader-validate`)

`sci push jscadui/grader-validate` runs `npm run grader-validate` on the CI
host (`packages/agent-loop/docs/user-manual.md`, Grader validation) after the
same sandbox check as `ci/eval` and a `npx playwright install chromium`. The
script's `UNTIL` picks the last stage; edit it in the working tree before
pushing. Output lands in the job's `grader-validation/`; fetch a render with
`sci artifact JOB grader-validation/<file>.renders/<case>-1/iso-front.png`
or copy the directory with `scp`.

## Regrade check (`ci/regrade`)

Copy the result files you want regraded into `regrade-input/` at the repo
root (untracked; `sci push` sends untracked files that are not gitignored, so
this is the only way to hand it files), then:

```sh
sci push jscadui/regrade
```

runs `--regrade` (`packages/agent-loop/docs/user-manual.md`, Regrading) on a
copy of each file in the crt sandbox (same check as `ci/eval`,
`scripts/eval-sandbox-setup.sh --check`), writing each regraded copy to
`regrade-output/` and leaving `regrade-input/` untouched, then diffs each
pair with `eval/regrade-diff.js`, printing one line per run whose grading
changed (old → new) and a final count. It exits non-zero when any run's
grading changed, a file failed to regrade, or `regrade-input/` was empty.
Empty or remove `regrade-input/` once you're done with it; `regrade-output/`
is gitignored.

## Regrade check (complex) (`ci/regrade-complex`)

Recalibrates a complex pass: copy the result files, not their `.renders/`
directories (the host makes those again), into `regrade-input/`, and a
reviewed label set as `regrade-input/labels.json`
(`packages/agent-loop/docs/user-manual.md`, Grader agreement) if you want
agreement checked, then:

```sh
sci push jscadui/regrade-complex
```

copies each complex result file into `regrade-output/`, leaving
`regrade-input/` untouched (a staged file whose `suite` is not `complex` is
skipped, with a note, instead of copied), after the same sandbox and
describer checks as `ci/eval-complex`
(`scripts/eval-sandbox-setup.sh --check`, `scripts/describer-setup.sh
--check`) and installing Playwright's chromium. It then runs `npm run
describe -- --rerender --all` on the copies (rebuilds and renders every
rendered or stale run, then describes every run), `npm run judge -- --all`,
and, when `regrade-input/labels.json` is present, `eval/grader-agreement.js`
against the copies. It exits non-zero when a build, either check, the
describe stage or the judge stage fails, or `regrade-input/` held no complex
result files; the judge is skipped when describe exits 2 (a stop, same as
`ci/eval-complex`). Fetch `regrade-output/` within `CI_WORKTREE_TTL` of the
job ending.

## gpu-poll

The GPU host polls GitHub (outbound HTTPS only; no runner, no inbound ports).
For each open PR from this repository (forks are ignored) whose head commit has
no `openscad-gpu` status, it:

1. checks the trust gates (below) and skips with an explanatory PR comment if
   they fail — skipped code is never executed,
2. sets the status to `pending`,
3. fetches the PR head into the simple-ci workspace clone
   (`git fetch origin +refs/pull/N/head:refs/ci/pr-N`),
4. submits `ci/gpu-test` for the head commit with `POST /job`, so the run
   shares the worker pool, isolation, logging and kill handling with every
   other `sci push` job,
5. waits for the job (killing it past `CI_TIMEOUT_MINUTES`),
6. sets `success`/`failure` and comments on the PR with the last 80 log lines
   (full log stays in `~/ci-logs/<job>.log` on the host).

`ci/gpu-test` runs `node scripts/fetch-deps.js`, fails if that changes a
tracked file, then `exec ci/test` — the same script `sci push` runs.

Runs are serial. A PR comment that is exactly `/gpu-retest`, from the owner, a
member or a collaborator, re-runs the head commit. Use it after a run was
killed (its status stays `pending`) or to confirm a suspected flake.

PRs are only the CI channel for cloud sessions. Merging stays fast-forward only (root `CLAUDE.md`);
when a PR's commits reach `main`, GitHub marks the PR merged. Local sessions
never open PRs: verify, fast-forward, push.

### Trust gates

PR code executes on the GPU host as `s-ci`, which owns the CI workspace. Two
gates fail closed (any error establishing trust means no run):

- **Author allowlist.** Only logins in `CI_TRUSTED_USERS` (default: the repo
  owner) auto-run. Other authors get one `⏭️ skipped` comment per head commit.
- **Harness pin.** A head commit touching `ci/` or `scripts/` never runs on
  author trust alone — those paths define how a run executes. An owner
  `/gpu-retest` posted *after* the head commit approves the harness diff and
  runs it. Re-runs of an already-evaluated commit likewise need `/gpu-retest`.

### Setup on the GPU host (Void Linux / runit)

1. Create a fine-grained token (GitHub → Settings → Developer settings →
   Fine-grained tokens) for `jbroll/jscadui` only, with:
   - Commit statuses: Read and write
   - Pull requests: Read and write (for comments)
   - Contents: Read-only
2. Keep a checkout of `main` for the poller itself, e.g. `~/src/jscadui-ci`
   (readable by `s-ci`). It doesn't need to match what is being tested;
   `git pull` it to update the poller.
3. Write the token to a root-only file (NOT an `s-ci`-readable env file —
   queued jobs run as `s-ci`, so anything `s-ci` can read, PR code can read):
   ```sh
   sudo install -m 700 -d /etc/gpu-poll
   sudo sh -c 'printf %s "github_pat_..." > /etc/gpu-poll/token'
   sudo chmod 600 /etc/gpu-poll/token
   ```
4. Install the service from the repo (`ci/runit/gpu-poll/`):
   ```sh
   sudo mkdir -p /etc/sv/gpu-poll/log /var/log/gpu-poll  # svlogd needs the log dir to exist
   sudo cp ci/runit/gpu-poll/run /etc/sv/gpu-poll/run
   sudo cp ci/runit/gpu-poll/log/run /etc/sv/gpu-poll/log/run
   sudo chmod 700 /etc/sv/gpu-poll/run     # token is read before chpst; keep unreadable
   sudo chmod +x /etc/sv/gpu-poll/log/run  # plain cp drops the exec bit
   sudo ln -s /etc/sv/gpu-poll /var/service/
   sudo sv status gpu-poll          # logs via svlogd at /var/log/gpu-poll/
   ```
   The `run` script reads the token while still root, then `exec chpst -u
   s-ci`. `ci/gpu-poll.sh` remains as a fallback for hand runs outside runit.
5. One pass by hand to check the setup (as `s-ci`, with the env the service
   sets): `node ci/gpu-poll.mjs --once`.
6. After pulling poller updates: `git -C ~/src/jscadui-ci pull && sudo sv
   restart gpu-poll`.

Host requirements for `ci/gpu-test` are the same as for simple-ci: `openscad`
on `PATH` (`/home/john/bin`), GNU `patch`, `git`, and HTTPS access to GitHub.
`openscad-parser` is a git dependency pinned by commit in
`packages/openscad/package.json`; `npm install` fetches and builds it, so no
host-local parser checkout is needed. `ci/test` runs `scripts/fetch-sources.js`
before `npm install`, which checks out the pinned `@jscad/modeling`,
jscad-fluent and jscad-anchors forks into the worktree's `.deps-cache/`, so no
sibling checkouts of any of them are needed either (`docs/CLOUD_SESSION.md`).
Reference STLs are cached in the service user's `~/.cache/jscadui/openscad-stl/`.

If runs can exceed the server's `CI_JOB_TIMEOUT` (simple-ci's default is
3600s; this host sets 7200 in `/etc/ci-server/env.sh`), raise it on the host
and restart `ci-server`; a job keeps the limit it started with. The poller's
own timeout only kills via the API, it cannot extend the runner's `timeout`.

Options (environment): `CI_REPO`, `CI_TRUSTED_USERS`, `CI_SCI_REPO` (default
repo basename), `CI_SCRIPT` (default `gpu-test`), `CI_WORKSPACE` (default
`/home/john/ci-workspace`), `CI_SERVER_URL` (default
`http://127.0.0.1:8080`), `CI_POLL_SECONDS` (60), `CI_JOB_POLL_SECONDS`
(15), `CI_TIMEOUT_MINUTES` (180).

### Security

- Only PRs whose head branch is in this repository run; code from forks never
  runs on the host. Same-repo is necessary but not sufficient — the trust
  gates above are the actual boundary.
- The token lives only in the poller process: it is read from a root-only file and
  never exported to job environments. Scope it to this repository and the
  permissions above; nothing else.
- `/gpu-retest` is honoured only from owner/member/collaborator comments, and
  for harness-touching heads only when posted after the head commit.
- Residual risks (accepted, documented): jobs run as `s-ci`, which owns the
  workspace clones — malicious code that passes the gates could tamper with
  base clones, reach the local simple-ci API, or exhaust disk. Author-only
  execution is therefore load-bearing, not defense-in-depth. A separate job
  user with a read-only workspace, egress filtering and disk quotas would
  remove it; that work is not in this PR.
