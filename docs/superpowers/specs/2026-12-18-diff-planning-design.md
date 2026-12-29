# Diff planning — Design

`explorbot plan [path] --diff [base]` writes a test plan for the code changes of the current branch. `explorbot test --diff [base]` does the same and then runs the plan and writes the session report; `explorbot explore --diff [base]` steers exploration to the changed pages. All three are made for PR review: a deploy preview is up, the branch is checked out, and the question is "what in this preview must be tested because of this diff".

Today the Planner proposes scenarios from what a page *shows*. It has no idea what *changed*, so a PR that touches one validation rule gets the same plan as any other run. This design adds the missing input: a **change digest**, produced from the diff by a new agent that reads code the way Scout reads documentation, and a planning flow that walks the affected routes instead of one page.

~~~bash
explorbot plan / --diff origin/main --base-url https://pr-482.preview.example.com
explorbot plan / --diff                      # base = origin's default branch
explorbot plan /admin --diff origin/main --spec output/docs
explorbot plan / --diff origin/main --repo ../app            # Explorbot lives outside the app repo
explorbot plan / --diff origin/main --repo https://github.com/org/app/tree/feature-x
explorbot test --diff origin/main --base-url https://pr-482.preview.example.com   # plan and run in one go
explorbot test diff-origin-main-3f9c2ab 3    # later: rerun one test of that plan
~~~

## Flow

~~~
git diff (merge-base of <base> and HEAD)          deterministic, src/utils/git-diff.ts
   │   changed files, per-file patches, commit subjects
   ▼
Odysseus.survey(diff)                              AI, read-only sandbox: repo + patches + spec
   │   change digest (markdown): one section per changed capability, with routes
   ▼
for each affected route (bounded)                 deterministic loop, PlanCommand
   │   Navigator.reach(route) from the start URL  ── verified against the live preview
   │      ├─ reached  → Planner.plan(area) on that page, <code_changes> injected
   │      └─ not reached → scenarios go to the start-page plan, entered through navigation
   ▼
changes with no route → one plan on the start URL, <code_changes> + target patterns
   ▼
output/plans/diff-<base>-<commit>.md              the digest and the route check on top, then one Plan per page
   ▼
(test --diff) run every test → SessionAnalyst       reads the top of the plan: what was not reached goes into the report
~~~

Three properties hold the design together:

- **Code proposes, the preview decides.** A route read from source is a guess until the browser has opened it. Every route is verified by navigation before a plan is anchored to it — the "generate-then-verify" rung of the regex-vs-AI ladder. A wrong guess costs one failed `reach`, never a plan full of dead URLs.
- **The Planner stays page-based.** It still researches a real page and proposes scenarios for it. The diff changes *which* pages it is put on and *what it is told to look for*, not how it plans.
- **Nothing is framework-specific in code.** Routing conventions live in the model's knowledge and are found by reading the repository. The code never contains a framework name, a route-file path or a route regex.

## The diff (data tier)

`src/utils/git-diff.ts` — deterministic, no AI. Git is the parser.

| Value | Source |
|---|---|
| base | `--diff <ref>`; without a value, `git symbolic-ref refs/remotes/origin/HEAD` |
| source | the working tree; with `--from <branch>`, that branch, tag or commit (also looked up as `origin/<branch>`), read from git objects without a checkout |
| range | `git merge-base <base> <source>` → source, so a branch is compared to where it forked, not to commits that landed on base since |
| changed files | `git diff --name-status -M` — added / modified / deleted / renamed |
| size | `git diff --numstat` — binary files show as `-` and carry no patch |
| patches | `git diff -U10` per file, each capped (default 400 lines, the cut is stated in the file) |
| intent | `git log --format=%s%n%b <merge-base>..HEAD` — commit messages say what the author meant |

### Which repository

| `--repo` | Repository under review |
|---|---|
| absent | the git root of the working directory (`git rev-parse --show-toplevel`) — Explorbot runs inside the application repo, the CI case |
| a path | that checkout, as it is on disk, uncommitted changes included |
| a git URL, optionally `/tree/<branch>` | cloned under `output/odysseus/repos` and refreshed on each run, through the cloning code `--docs` already uses (`src/utils/docs-repo.ts`, extended to fetch the base ref and enough history for a merge base) |

`--repo` is repeatable, for an application split across repositories (backend and frontend). Each one is diffed against the base; a repository with no changes is still mounted, so a backend change can be traced to its callers in an unchanged frontend. That turns the weakest shape below, "backend only, UI elsewhere", into the monorepo case.

`--diff` and `--repo` are run-level flags, declared once as `BaseOption` subclasses in `src/commands/options/` and registered by the bins that offer them. `plan`, `test` and `explore` all read the same values from one declaration.

Uncommitted changes are part of the diff, so the command is useful locally before a push. When the working tree is dirty the run says so: a deploy preview only runs pushed commits, and the plan may cover code the preview does not have.

The first run in a project logs one line stating that tracked source files are sent to the configured AI provider. It is on by default.

Fails loudly: not a git repository, unknown ref, no merge base (shallow clone — the message says `git fetch --deepen` / `fetch-depth: 0`). An empty diff ends the command with "no changes against <base>" and exit code 0.

## Odysseus (new agent)

**Odysseus charts** — named for the captain who had to take his ship between Scylla and Charybdis and choose which side to pass: he reads the diff and picks the course through it. It reads the diff and the repository and reports which user-facing behaviour changed and where in the application it surfaces. It never sees the application; the repository is its only source of truth. That is the mirror image of Scout, and the reason it is a separate agent: Scout **scouts** documentation for one page the Planner is already on; Odysseus decides *which pages* there are to plan. Different corpus, different output, different moment in the flow.

`src/ai/odysseus.ts`, tools in `src/ai/odysseus/tools.ts`, created through `ExplorBot.agentOdysseus()`. Model: `ai.agents.odysseus.model`, falling back to the agentic model.

### Sandbox

Same toolkit as Scout — `bash` + `readFile` over a read-only copy, nothing outside it reachable. The sandbox-building code in `scout/tools.ts` is extracted to a shared helper so the two agents do not duplicate it. Mounted:

| Path | Content |
|---|---|
| `/repo/**` | git-tracked text files of the repository as checked out (`git ls-files`), so untracked `.env` files never enter. With several `--repo`, one directory each: `/repo/<name>/**` |
| `/diff/<path>.patch` | one patch per changed file |
| `/diff/deleted/<path>` | the base version of deleted files (a removed page is still a route to test for a clean 404 or redirect) |
| `/spec/**` | the application spec and Scout docs corpus, when `--spec` / `--docs` are set |

Size: files over 256 KB are skipped; if the repository exceeds the file cap, changed files and their directories are mounted first and the prompt states that the copy is partial. Whether a lazy read-only overlay (`just-bash` `OverlayFs`) can replace the copy for large monorepos is an implementation check, not a design decision.

CLAUDE.md's negative contract gets one more exception line: Odysseus shares Captain's `bash` + `readFile` over a read-only copy of the repository under review.

### Prompt (principles, stated generally)

The system prompt lists changed files with status and line counts, the commit subjects and the documented page URLs from the spec. The model learns the stack from the repository itself. Its rules:

- Find how this repository declares routes — a file-system convention or a route table — by reading it. Report a route only when a declaration supports it.
- Trace each changed file **upward** to what the user reaches: follow its importers, renderers and callers until a route entry is found. A changed file that is itself a route entry needs no tracing.
- A change that handles a submission (a create, update, delete, upload) is tested from **the page that hosts the control that triggers it**, not from the handler's own address.
- A change in a server endpoint is traced to its **callers in the UI code** when they are in the repository. When they are not, look for the capability in `/spec` and report the documented page as an inferred route.
- A change in shared code (a layout, a base component, a model, a policy, middleware) reaches many pages: report the narrowest scope that covers it and name a few representative routes rather than every one.
- Write routes as URL patterns in the knowledge grammar, a dynamic segment becoming `*`. Account for mount points, base paths and prefixes that the route declarations show.
- Say plainly when a change has no user-visible surface, and when a surface exists but no route could be found.
- Find every condition the code places in front of the changed behaviour — identity, role, existing data, settings, an earlier step — and state it as something a tester can arrange or check.
- Describe the present state only, in what a browser shows, with visible text and values quoted exactly. No history, no intent, no source identifiers outside the closing Source list.

No framework is named in the prompt.

### Output: the change digest

Odysseus ends the way Scout does: its final message is the result, no closing tool call and no schema. The digest is a markdown document, one `##` section per changed capability, written for the Planner to read as it is:

~~~markdown
Project titles now have a length limit. It applies where a project is created and where it is renamed.

## Limit the project title length

<!-- target: web -->

### Routes

- /projects/new
- /projects/*/settings
  - ?tab=general — required, opens the tab that holds the title

### Requires

- signed-in owner or admin of the project
- one existing project

### Steps

- open the Title field for editing

### Inputs

- Title — text field at the top of the form, required

### Cases

- title of 120 characters → saved
- title of 121 characters → rejected with "Title is too long (maximum is 120 characters)"
- empty title → rejected

### Source

- app/models/project.rb
- app/javascript/components/TitleField.tsx
~~~

The digest answers three questions for the Planner and leaves the rest to it: what the change is about, how to get to the pages where it can be tested, and which cases cover it.

- **Summary** opens the digest: two to four short paragraphs before the first heading, with no heading of their own. It travels with every page's sections into the Planner.
- **Scope** is user actions: something a user can create, change, delete, submit, grant, revoke, reveal or copy. A change of appearance only (layout, colours, icons, titles, wording) gets no section; the summary names it in one sentence.
- **Routes** are bare paths, one item per page. Address parameters the change depends on are sub-items of their route, starting with `?`.
- **Requires** is the state that must exist before the route is opened, and nothing else. Each scenario opens with steps that establish it; a requirement that cannot be established stops the test there.
- **Steps** are the actions between opening the route and the point where the changed behaviour becomes available. The action under test is a case, not a step. Omitted when the route is enough.
- **Inputs** are values entered or picked on the page. Address parameters are not inputs.
- **Cases** are `situation → outcome` lines: the main action, then each input's variations, then failures. Nothing about what the application did before.
- **Source** closes the section: changed file paths, the only place code is named. No file, template, class, method, variable or selector names appear anywhere else, since they are invisible in the browser and a digest travels into plans and reports.
- No section repeats another: what is in Routes is not restated in Requires or Steps.

Code reads two things, both through `mdq()`, and they are the whole grammar:

| Item | Form | Read by |
|---|---|---|
| `target` | the `<!-- target: ... -->` comment under the section heading: `web` or `api` | deciding whether the section is planned in the browser; a digest with no `web` section ends `plan --diff` and `test --diff` before the browser starts |
| routes | the first line of each item under `### Routes`, URL patterns in the knowledge grammar | the route loop and the prefer list |

Validation is a structural check in the same spirit as `findPlanMarkdownProblems`: the digest opens with its summary, every `##` section has a `target` from the closed set, every route is a pattern `isUrlPattern` or a plain path accepts, a `web` section without routes is allowed and means "no route found". Problems are sent back to Odysseus once to fix; a section that is still invalid is kept as prose and treated as `web` without routes, so a formatting slip costs precision, never coverage.

Saved at `output/odysseus/<base>-<commit>[-dirty].md`, named like the plan file it leads to. A clean commit's digest is reused when the same diff is planned again; a dirty one is always rewritten. It is also an input in its own right — see `explorbot diff` below.

## Planning on the digest

### Routes become pages

`PlanCommand` delegates to a `DiffPlanCommand` when `--diff` is present (TUI: `/plan --diff origin/main`).

1. Collect the routes of all `web` sections, in the order the digest lists them. Routes of the same page family (`isSamePageFamily`) merge, their sections with them.
2. Resolve each against the start URL (`resolveTargetPath`, so `--base-url` scoping applies). A static pattern is visited; a dynamic one goes to `Navigator.reach(pattern)`, which already follows links or starts the flow that opens such a page.
3. A page counts as reached when the browser address matches the pattern. A redirect elsewhere, an error page or a failed `reach` marks the route unreached with the reason.
4. Bounded by `--max-pages` (default 8); the rest is listed in the summary, never silently dropped.

### What the Planner gets

On a reached page the Planner runs as today (research, application spec, Scout docs with the area title as the feature) plus one block:

~~~
<code_changes>
This page is affected by code changes under review.
…the digest sections whose routes led here, verbatim…
</code_changes>
~~~

and these rules:

- Most scenarios exercise the changed behaviour: the new path, its boundaries, the cases the patch names.
- Some scenarios cover what sits next to the change on this page and must still work.
- A stated prerequisite that the scenario cannot arrange is written into the scenario, not ignored.
- Where the application spec and the code changes disagree, the code changes are newer: the spec describes the application *before* this branch. That contrast is itself a scenario source — documented behaviour the diff did not mean to touch is regression coverage.

`--focus`, `--style`, `--tests` keep their meaning, applied per page.

### Unreached routes

A route the Navigator could not open is not dropped. It is handed to the Planner on the start page as `<target_pages>`: the pattern, what changed there, and how the code says a user gets in. The Planner writes scenarios whose steps *enter* that page from the start URL. Reaching the page becomes part of the test, which is the right place for it when entering takes a flow (create a record, finish a wizard).

No new envelope key: a scenario's `url:` line stays a real, visited URL, and target patterns live in the scenario steps as prose. A pattern in an envelope would be read only by the model, which fails rule 1 of the envelope checklist.

### `--prefer`

`plan` does not take `--prefer`. The flag steers *exploration*, and that is where the digest meets it: `explore --diff` adds the digest's routes to the prefer list, so the existing preferred-pages machinery (`explorePreferredPages`, the priority in sub-page discovery) focuses a run on changed URLs with no new code path. The digest already emits routes in the prefer grammar for that reason.

### Sections without a route

- `web`, no routes → planned on the start URL with `<code_changes>`; the scenario has to find the feature.
- `api`, no UI caller found → listed in the summary with the endpoints, and the hint that `explorbot api` covers it. Not planned in the browser.
- `none` → listed with its reason. A reviewer must see what the plan does *not* cover.

### Result: the plan file

One file, `output/plans/diff-<base>-<commit>.md` (naming below). It opens with a **plan description** — free markdown before the first `<!-- suite -->` — and continues with one Plan per page:

~~~markdown
## Changes under review

origin/main...feature/title-limit (4 commits, 11 files)

…the digest, as Odysseus wrote it…

## Route check

| Change | Route | Result |
|---|---|---|
| Project title length limit | /projects/*/settings | reached: /projects/41/settings — 6 tests |
| Invite by email: role selector | /team/invite | reached — 5 tests |
| Archive project | /projects/* | not reached: redirected to /login — 3 tests start from / |
| Billing webhook signature | POST /webhooks/stripe | not planned: API only, no caller in the UI |
| Export job retries | — | not planned: no user-visible surface (background job) |

<!-- suite -->
# /projects/41/settings
…
~~~

The parser already skips whatever precedes the first suite, but saving a plan drops it. That gap is closed in `test-plan-markdown.ts`, the format's single owner:

- `Plan.description` — optional markdown, read from the text before the first `<!-- suite -->`, written back in the same place by `savePlansToMarkdown`. Old plan files have none and load as before.
- It is prose for readers, human and model. No code branches on its content, so it is not an envelope item; the only rule is the one the validator needs — no `#` headings and no `suite` / `test` comments inside it.
- Useful beyond diffs: a hand-written plan can now carry its own notes and keep them across `plan:save`.

The command prints the route check table as its summary. A diff with nothing plannable still writes the file — description, no suites — and exits with code 0: "nothing to test in the browser" is a result, not a failure.

## `explorbot diff`: the digest on its own

~~~bash
explorbot diff origin/main                       # runs Odysseus, prints the digest, saves it
explorbot diff origin/main --repo ../app --spec output/docs
explorbot plan --diff output/odysseus/origin-main-3f9c2ab.md --base-url https://pr-482.preview.example.com
~~~

`diff [base]` is the first half of planning as a command: compute the diff, run Odysseus, print the digest and the path it was saved to. It starts no browser and needs no URL, so it is quick, it runs where the checkout is, and it is the natural harness for the route-accuracy benchmark.

`--diff` then takes **either a git ref or a digest file**. The distinction is structural: a value that is an existing markdown file is a digest, anything else is a ref. Given a file, the commands skip git and Odysseus and go straight to the route loop. That decomposition buys:

- **Review before planning.** The digest is the cheapest place to catch a wrong route or a misread change. A person edits the markdown — fixes a route, adds one, deletes a section that should not be tested — and plans from the edited file.
- **Split environments.** The digest is made in the job that has the repository; planning and testing run later, against the preview, with no checkout and no source access.
- **Other authors.** The grammar is one entry and one table, so a digest can be written by hand or by another tool from a ticket or a PR description. Odysseus is then one producer of the format, not a requirement.

The digest is passed through `--diff`, not `--spec`. The two inputs mean opposite things: the spec describes the application as it *was* and is matched to the page the Planner is already on; the digest describes what *changed* and decides which pages get planned at all. Fed in as a spec, a digest would lose the route loop and the before/after contrast, and its pages would not satisfy the spec's page contract. `--spec` keeps its role and combines with either form of `--diff`.

For a digest to stand alone it carries its origin in frontmatter, read by code for the plan file name and the summary line: `base`, `head` (short SHA), `dirty`. All optional — a hand-written digest without them plans into `diff-<digest file name>.md`.

## Three modes, one flag

`--diff [base | digest file]` is the shared option; each command does its own job with the digest.

| Command | Does |
|---|---|
| `explorbot diff [base]` | writes and prints the digest, nothing else |
| `explorbot plan [path] --diff [base]` | writes the plan file and stops |
| `explorbot test --diff [base]` | writes the same plan file, runs every test in it, writes the session report |
| `explorbot explore [path] --diff [base]` | adds the digest's routes to the prefer list and explores: changed pages first, planned with `<code_changes>`, then on from there as exploration does |

~~~bash
explorbot plan --diff origin/main --base-url https://pr-482.preview.example.com
explorbot test --diff origin/main --base-url https://pr-482.preview.example.com
explorbot test --diff                     # base = origin's default branch
~~~

With `--diff` the path of `plan` and the plan file of `test` become optional: the start URL defaults to the root of the base URL, and there is no plan to name yet. `test <planfile> --diff` together is an error — a plan file is either given or made.

`plan --diff` and `test --diff` share `DiffPlanCommand`; `test` then hands the fresh plan to `TestCommand` and ends with the session report, the tail of today's `test <planfile>`. `explore --diff` goes through the existing preferred-pages machinery (`explorePreferredPages`, the priority in sub-page discovery), so it needs no route loop of its own. Build order: plan, test, explore.

In the TUI: `/plan --diff origin/main`, then `/test *`.

### The plan file is tied to the commit

~~~
output/plans/diff-<base>-<commit>.md        diff-origin-main-3f9c2ab.md
output/plans/diff-<base>-<commit>-dirty.md  when the working tree has uncommitted changes
~~~

`<commit>` is the short SHA of HEAD in the repository under review. A name without it would be reused across branches and across pushes, and `test` would happily run yesterday's scenarios against today's diff. With the commit in the name:

- A new commit or another branch gives a new file. Nothing stale is ever picked up, because `--diff` always plans from the current diff and never looks for an existing plan.
- Running the tests again is explicit and uses the ordinary form — `explorbot test diff-origin-main-3f9c2ab`, or `… 3` for one test. The command prints that line when it finishes, as `plan` does today.
- The same commit planned twice overwrites its own file. A `-dirty` file is always rewritten, since its content can differ from run to run.

With several `--repo`, the first one names the file. This naming is a branch of `generatePlanFilename`, the one place plan file names are made, and is documented in `docs/web-testing/planner.md` and `docs/reference/commands.md` next to the URL-based names.

## The report

What Odysseus pointed at and the browser could not open is a finding of the review, and it has to survive to the document people read. The session report is that document, and SessionAnalyst is its only writer.

- **Input.** `report(tests)` already receives the tests; each knows its plan. The descriptions of the plans behind the executed tests are added to the Analyst's payload as `<plan_context>`. No new parameter, and nothing diff-specific: any plan with a description gets the same treatment.
- **Rule**, stated generally: plan context describes what the run set out to cover. Whatever it lists as not reached or not planned is reported under Coverage with its stated reason. It is neither a defect nor an execution issue — the run never got to judge it.
- **Format.** No new section. `## Coverage` gains a third line next to Pages and Features:

~~~markdown
## Coverage
- Pages: /projects/41/settings, /team/invite
- Features: project title limit, invite role selector
- Not covered: Archive project (/projects/* redirected to /login) · Billing webhook signature (API only) · Export job retries (no user-visible surface)
~~~

- **The headline** may use it: when most of a diff could not be reached, that is the standout fact about the run.

Two edges:

- A test that was planned from the start URL *because* its route was unreached is an ordinary test. If it passes, the route was entered after all and the Analyst sees a visited URL that contradicts "not reached" — the action log wins, as it already does over scenario titles.
- When nothing could be planned there are no tests and no report. The plan file with its route check is the output, and `test --diff` says so before exiting.

## Repository shapes

| Shape | How routes are found | Expected quality |
|---|---|---|
| **Frontend only** | changed file → importers → route entry. Everything needed is in the repo. | High |
| **Monorepo, frontend change** | same; Odysseus finds which package is the web app from the repository and reads that package's routes. A shared-package change is traced across package boundaries through imports. | High |
| **Monorepo, backend change** | changed handler → its endpoint → who calls that endpoint in the UI package (path string or generated client function) → route. | Medium: breaks when the client is generated at build time and absent from git, or when endpoints are assembled from fragments |
| **Backend only, server-rendered** (MVC) | the backend *is* the UI: handler → route table → page; views and templates trace to the handlers that render them. | High |
| **Backend only, UI elsewhere** | no route exists in the repo. Capability terms and endpoints are looked up in `/spec`; a match gives an `inferred` route. Without `--spec` the area is planned from the start URL, or reported as API-only. | Low without `--spec`, medium with it; the monorepo row applies when the UI repository is passed as a second `--repo` |

The last row is where `--spec` stops being optional context and becomes the map. The summary says so when it happens: "N changes could not be mapped to a page — a spec bundle (`explorbot docs collect`) would let them be placed".

## Evaluation on known frameworks

This is the check that the general rules are enough — none of it becomes code or prompt text.

**Next.js**

| Change | Trace | Result |
|---|---|---|
| `app/(dashboard)/projects/[id]/settings/page.tsx` | the path is the route; group dropped, `[id]` → `*` | `/projects/*/settings`, declared |
| `components/TitleField.tsx` | importers → form → page files | each importing page, capped to representatives |
| `app/(dashboard)/layout.tsx` | shared code rule | `/**` under that segment, 2–3 representative pages |
| `app/api/projects/route.ts` | endpoint → `fetch('/api/projects'` callers → page | route of the calling page; API-only if no caller |
| server action in `actions.ts` | callers → form component → page; submission rule | the page hosting the form |
| `middleware.ts`, `next.config` redirects/basePath | cross-cutting | the matcher's paths; basePath applied to every route |

Weak spots: parallel and intercepting routes (a modal route whose URL depends on where you came from) — caught by verification, the page simply is or isn't reached; `pages/` and `app/` routers coexisting; i18n prefixes. Overall **high**.

**Rails**

| Change | Trace | Result |
|---|---|---|
| `ProjectsController#update` | `routes.rb` `resources :projects` → PATCH `/projects/:id`; submission rule → the edit form | `/projects/*/edit` |
| `#create` / `#destroy` | same rule | `/projects/new` / the list or show page holding the delete control |
| `app/views/projects/_form.html.erb` | who renders the partial → `new`, `edit` | both pages |
| `app/models/project.rb` validation | controllers using the model → their forms | forms that submit the validated attribute |
| policy / `before_action` | controllers it guards | those pages, prerequisite: the role |
| job, mailer | what enqueues it → controller action → page | the triggering page; the effect itself is `none` or async, said in `behaviour` |
| migration | the model, then as a model change | usually folded into another area |

Weak spots: the route table is a DSL, not a list — nested `scope` / `namespace` / `concern` / mounted engines must be read correctly, and `rails routes` cannot be run in the sandbox; Turbo frames and Stimulus make "the page hosting the control" less obvious; an API-only Rails app falls into the "UI elsewhere" row. Overall **high for controllers and views, medium for models and concerns** (fan-out).

**Laravel**

| Change | Trace | Result |
|---|---|---|
| controller method | `routes/web.php` → URI; submission rule | the page with the form |
| `FormRequest` rules | type-hinted in a controller method → route → form | the form page, with exact rules quoted — the best-case input for boundary scenarios |
| Blade view / component | `view('…')` callers, `@include` / `<x-…>` users → controller → route | rendering pages |
| Livewire component | routed directly, or embedded in a Blade view → that view's route | the hosting page |
| Inertia page | `Inertia::render('Projects/Edit')` → controller → route; a changed `resources/js/Pages/**` file goes the other way | exact |
| policy / gate / middleware | routes and controllers that apply it | guarded pages, prerequisite: the role |
| `routes/api.php` | endpoint → JS callers in `resources/js` | calling page, else API-only |

Weak spots: route groups with prefixes and `Route::resource` expansion, package-registered routes (Filament, Nova, Jetstream) that appear in no route file — a changed Filament resource has a route only by convention. Overall **high for hand-written MVC, medium for admin-panel packages**.

**Router-config SPAs** (React Router, Vue Router, Angular, Ember): a route table in code, lazy imports from it; the upward trace ends in the table. High, with hash-routing and a non-root mount as the usual traps — both absorbed by verification.

What every case shares: the failure is a missing or wrong route, never a wrong test. Verification turns a wrong route into an "unreached" line and a start-page scenario.

## `--spec`

The spec is used three times, each for a different question:

1. **Odysseus — where?** Documented page URLs are listed in its prompt and the bundle is mounted at `/spec`. A route found in code that matches a documented page is confirmed; a capability with no route in code is placed through the spec (`inferred`).
2. **Planner — what is there?** Unchanged: the spec page for the reached URL is injected as `<application_spec>`, and Scout retrieves related docs for the area.
3. **Planner — what was it before?** The spec was collected before this branch. Against `<code_changes>` it gives before/after, which is what turns "test the title field" into "titles up to 255 characters were accepted; the limit is now 120".

## Boundaries

| Piece | Tier | Rule it follows |
|---|---|---|
| `git-diff.ts` | data / util | deterministic; git parses, no regex over patches |
| Odysseus | agent, verb **charts** | judgment about meaning: what a change is for and where it surfaces. No HTML, no browser, no config reads |
| route → page | Navigator | existing `reach`; no new navigation logic |
| scenarios | Planner | existing `plan`; one new context block, set like Scout's docs |
| plan description | `test-plan-markdown.ts` | free markdown before the first suite, round-tripped; no code reads its content |
| not-covered lines | SessionAnalyst | reads plan descriptions as context; still the only writer of the report |
| orchestration | `DiffPlanCommand` | the loop over routes, the route check table; `test --diff` chains it with `TestCommand` |
| CLI | `src/commands/options/` + `bin/explorbot-cli.ts` | `--diff` and `--repo` as shared options; `--max-pages` passed to the command, nothing else |

CLAUDE.md updates: Odysseus in the agent contracts, the architecture tree, the "No HTML" row and the filesystem-tools exception; the plan description in the Test plan row of the data formats; the Coverage line in the Session report row.

## Testing

- **Unit** — digest validation: surface vocabulary, route cells, a section without a table. Plan description: round trip through save and load, a file without one, the validator rejecting a `#` heading inside it.
- **Unit** — `git-diff.ts` against a throwaway repository built in a temp dir: merge-base range, uncommitted changes, renames, deletions, binary files, patch caps, missing base ref, shallow clone, a second repository without changes.
- **Integration (aimock)** — Odysseus: the prompt carries the changed-file list and commit subjects, the sandbox exposes `/repo`, `/diff`, `/spec` and nothing else; a malformed digest is sent back once and then degrades to prose. Analyst: `<plan_context>` is in the payload when a plan has a description and absent otherwise. Planner: `<code_changes>` and `<target_pages>` appear when set and are absent otherwise. `DiffPlanCommand`: reached, unreached, API-only and no-surface sections each land where the design says.
- **Route accuracy (real models, not CI)** — small fictional repositories under `test-data/diff-repos/`, one per shape and framework above, each with prepared branches and the expected routes. A script reports recall and precision per case; this is the number to watch when the prompt or the model changes, and it fits the `model-benchmark` skill.

## Not in this design

- `explorbot api plan --diff`. The digest already separates `api` sections with their endpoints, so apibot can consume the same digest later.
- Reading a PR from the forge (description, linked issue, review comments). `--focus` and `--knowledge` carry such intent today.
- Running the repository's own tooling (`rails routes`, `artisan route:list`, a build). The sandbox executes nothing from the repo.
- Posting the plan or results back to the PR.

## Decisions

| Question | Decision |
|---|---|
| Where the repository lives | Both: the working directory by default, `--repo <path or git URL>` otherwise, repeatable |
| `--prefer` on `plan` | No. It belongs to exploration; `explore --diff` injects changed routes into it |
| `--diff` | A shared option, so `plan` and later `explore` read one declaration |
| Agent | New agent, Odysseus, verb **charts** |
| Uncommitted changes | Included, with a notice when the tree is dirty |
| Scope | Three modes on one flag: `plan --diff`, `test --diff` (plan, run, report), `explore --diff` (changed routes into the prefer list). Built in that order |
| Plan file name | `diff-<base>-<commit>.md`; `--diff` always plans fresh, a rerun names the file |
| `explorbot diff` | Runs Odysseus alone and prints the digest; `--diff` accepts that file in place of a ref, so planning is decomposed and the digest can be edited or hand-written |
| Digest format | Markdown, free prose; code reads only `surface` and the `Route` column, through mdq. No structured-output call |
| Unreached routes in the report | Carried in the plan description, read by SessionAnalyst, reported under Coverage |
| Source sent to the AI provider | On by default, one log line |
