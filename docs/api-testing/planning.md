# Planning API Tests

Chief plans the scenarios; how good they are depends on the context you give it. Start by feeding it what it needs, then choose how aggressively it should probe.

## Give Chief context

**The API spec** (optional). Chief reads the OpenAPI spec from your `spec` config, when there is one, to learn paths, methods, and request/response schemas. It also fetches live sample data from the endpoint — real IDs, enum values, field names — so the scenarios it writes reference data that actually exists instead of guessing. A good spec is the single biggest lever on plan quality; without one, Chief plans from the sample data, your knowledge, and standard REST conventions — see [Without a spec](./basics.md#without-a-spec).

**Endpoint knowledge.** The spec says what an endpoint accepts, not how your business rules work. Add that with `know`:

```bash
npx explorbot api know /users "CRUD for users. Admin role required for writes. IDs are UUIDs."
```

This writes a markdown file under `knowledge/` with `endpoint:` frontmatter:

```markdown
---
endpoint: "/users"
---
CRUD for users. Admin role required for writes. IDs are UUIDs.
```

Chief loads knowledge matching the endpoint it's planning, and Curler loads it again for the endpoint it's testing. When `plan` or `explore` runs, Chief first picks out the headers, query parameters and body fields the knowledge says to send, and every request whose path matches the file's `endpoint:` pattern carries them, the sample data fetch included. Headers from `api.headers` or `-H` take precedence over knowledge. Running `know` again on the same endpoint appends to the file. See [knowledge](../workflow/knowledge.md) for how matching and files work.

For a fact that should not be stored — a token, a one-off fixture — pass `--knowledge` instead. It applies to the run only:

```bash
npx explorbot api explore /users --knowledge '---
endpoint: /users/*
---
Send X-Api-Key: ${env.API_KEY} on every request'
```

**Requirements.** A folder of product requirements — markdown pages, a requirements workspace, or a Docbot spec — tells Chief how the product is meant to behave. Pass it with `--requirements`, or set `EXPLORBOT_SPEC`:

```bash
npx explorbot api explore /shares/tests --requirements ./requirements
```

Before Chief plans an endpoint, Scout searches the folder for what it says about that endpoint — and about the `--focus`, when there is one — and hands Chief a digest. Chief plans scenarios that check those rules, while request shapes still come from the spec, your own requests and real responses. The digest is saved under `scout/` in the output and reused for 6 hours. A folder with no markdown files is skipped with a warning; a missing one stops the run.

## Focus on one thing

When only one part of an endpoint changed, say so instead of testing all of it:

```bash
npx explorbot api explore /testruns/42 --focus "the suite_id field"
```

Chief plans only scenarios about the focus — for one field, its valid, invalid and missing values, not the rest of the body. Curler gets the same focus, so it treats everything outside it as setup and reports on the focus alone. The focus goes into the plan's file name (`testruns_42_the_suite_id_field.md`), so a focused plan does not replace the plan of a full run. A host that sets variables instead of flags passes it as `EXPLORBOT_FOCUS`.

## Bring your own requests

A request you already have is the shortest way to show what to test. `--body` takes a request body as inline JSON, as a file, or as a whole Postman collection:

```bash
npx explorbot api explore /users --body '{"name": "John", "email": "john@example.com"}'
npx explorbot api explore /users --body @user.json
npx explorbot api explore /testruns/42 --body @testruns.postman_collection.json
```

Chief and Curler get these requests as given: a scenario sends the body and changes only the part it is about. From a collection, every request that has a body is taken with its method, path, name and description — a name like `Non-existent suite_id on create -> 404` tells Chief what to expect; a request to another endpoint shows how to prepare the data. Collection variables are filled in, and a value left in `{braces}` is yours to replace. Authentication is not taken from the collection — it stays in `-H` or `api.headers`. The environment twin of the flag is `EXPLORBOT_API_BODY`, with the same inline JSON or `@file` value.

## Choose a planning style

A style tells Chief what kind of tests to prioritize. Four ship by default:

| Style | Focus |
|-------|-------|
| `normal` | Standard CRUD and happy paths — create, read, update, delete, verify status codes and schemas |
| `curious` | Maximum coverage — every field, every enum value, arrays, defaults |
| `psycho` | Malformed and extreme input — missing fields, injection payloads, wrong content types, boundary values |
| `hacker` | Security probing — infers hidden endpoints and undocumented fields from responses, then tries privilege escalation, IDOR, and auth-bypass against them |

Pick one with `--style`:

```bash
npx explorbot api plan /users --style hacker
```

Without `--style`, Chief uses `normal`. Styles are markdown files in `rules/chief/styles/`, so you can edit them or drop in your own. The cycling and customization mechanism is shared with web planning — see [planning styles](../workflow/planning-styles.md).

To run more than one style, list them with `--styles` — or with `EXPLORBOT_STYLES` for a host that sets variables. `explore` runs every listed style in that order; `plan` takes the first. A name that does not exist stops the run and lists the ones that do:

```bash
npx explorbot api explore /users --styles psycho,hacker
EXPLORBOT_STYLES=normal npx explorbot api explore /users
```

## Limit the number of tests

`--max-tests` — or `EXPLORBOT_MAX_TESTS` — caps how many tests a run makes: the scenarios of one plan for `plan`, tests in total for `explore` (it stops before the next style once the limit is reached), and the tests taken from a plan file for `test`. Without it a plan holds 3–10 scenarios and `explore` runs every style.

```bash
npx explorbot api explore /users --max-tests 5
```

## Replan from scratch or add to a plan

By default a `plan` run generates a fresh set of scenarios. When a plan already exists in the same run, Chief compares against it and adds only new, non-duplicate scenarios — it won't re-propose behavior it already covered, even under a different style. Pass `--fresh` to discard the in-progress plan and start clean:

```bash
npx explorbot api plan /users --fresh
```

This is what [`explore`](./running-tests.md) uses to give each style its own clean plan.

## Where plans land

Chief saves each plan to `output/plans/`, named after the endpoint (for example `output/plans/users.md`). The file is a standard Explorbot [test plan](../workflow/test-plans.md): a suite of scenarios, each with steps, expected outcomes, and a priority. Read it, edit it, or commit it — then run it as described in [Running API tests](./running-tests.md).
