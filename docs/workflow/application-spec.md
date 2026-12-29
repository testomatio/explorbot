# Application Specs

An application spec is a versioned Markdown bundle that gives Explorbot previously collected information about an application. It can be produced by Docbot, another documentation tool, or by hand.

Live HTML, ARIA, and screenshots remain the source of truth. Explorbot uses matching spec pages as supporting context and does not load the whole bundle into every prompt.

## Configure

Set the bundle directory in `explorbot.config.js`:

```javascript
export default {
  dirs: {
    spec: 'spec',
  },
};
```

Paths are resolved from the project directory. Use `--spec <path>` on a web command to override the configured bundle for one run. Both the bundle directory and its `index.md` path are accepted.

## Bundle structure

```text
spec/
|-- index.md
`-- pages/
    |-- home.md
    `-- users.md
```

This is the layout Docbot writes. `index.md` is an entry point for people and is not injected into agents. Page files may be nested anywhere in the bundle and must use the contract below.

## Page contract

A page is a Markdown file with this YAML front matter:

```markdown
---
format: explorbot-application-spec
version: 1
url: /users
---

# Users

## Purpose

Lists the application's users.

## User Can

- user can search users by name
  Proof: A search field is visible above the user list.

## User Might

- user might export the user list
  Signal: An unlabeled download control is present.

## Navigation

- Invite user: /users/invite
```

The front matter fields are mandatory:

- `format` must be `explorbot-application-spec`. It marks the file as a spec page; a Markdown file without it is not tied to any page, only searched by [Scout](#scout).
- `version` must be `1`.
- `url` is the URL pattern used to select the page for the current browser state. It supports the same patterns as [knowledge files](./knowledge.md#url-patterns).

The Markdown body is supplied to agents as written, so headings beyond those shown above are allowed. Use `User Can` only for observed capabilities and transitions. Put inferred or unverified capabilities under `User Might`; Explorbot will require confirmation from the live UI before relying on them.

Screenshots and other relative links may be included for readers, but Explorbot currently consumes the Markdown text only.

## Validation

Explorbot stops when the bundle does not exist, or when a spec page has an unsupported `version` or no `url`. Other Markdown files in the folder are never validated.

## Requirements folders

For a folder that Docbot did not write, such as a wiki, product requirements or a copy of a documentation site, use `--requirements <path>` (repeatable). Its files need no front matter and no particular layout: nothing is checked, and Scout searches the folder for what matters to the page being planned.

## Scout

Beyond the per-URL injection, the same bundle feeds the [Scout agent](../reference/configuration.md#scout-agent): when Scout is enabled, it searches the whole bundle (and any extra `ai.agents.scout.dirs`) for documentation relevant to the page being planned and reports it to the Planner. Pages already injected for the current URL are excluded from scouting, so the two channels never duplicate each other.
