import { parse as parseYaml } from 'yaml';

// ─────────────────────────────────────────────────────────────────
// Roles
// ─────────────────────────────────────────────────────────────────

const INTERACTIVE_ROLES = new Set(
  [
    'button',
    'link',
    'textbox',
    'searchbox',
    'checkbox',
    'radio',
    'radiogroup',
    'switch',
    'combobox',
    'listbox',
    'listitem',
    'menu',
    'menubar',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'tab',
    'tabpanel',
    'tablist',
    'slider',
    'spinbutton',
    'tree',
    'treeitem',
    'grid',
    'gridcell',
    'row',
    'rowheader',
    'columnheader',
    'toolbar',
    'progressbar',
    'buttonmenu',
    'comboboxbutton',
    'gridcellbutton',
  ].map((role) => role.toLowerCase())
);

const IGNORED_ROLES = new Set(['navigation']);

const NAME_KEEPING_ROLES = new Set(['button', 'link']);

const TEXT_ROLE = 'text';

// ─────────────────────────────────────────────────────────────────
// Tunables (knobs that change pipeline behavior)
// ─────────────────────────────────────────────────────────────────

const SIBLING_COLLAPSE_THRESHOLD = 50;
const SIBLING_COLLAPSE_KEEP_EACH_SIDE = 5;

// ─────────────────────────────────────────────────────────────────
// STEP 1 · Parse: YAML text → AriaNode[]
// ─────────────────────────────────────────────────────────────────

const normalizeScalar = (input: string): string | boolean | null => {
  let value = input.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  const lower = value.toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  if (lower === 'null') return null;
  return value;
};

// Parse one YAML node label like:  `button "Save"`,  `textbox "Email" [focused]`,  `heading "Title" [level=2]`
const parseLabel = (label: string): { role: string; name?: string; attributes: Record<string, string | boolean | null> } | null => {
  if (!label) return null;
  const trimmed = label.trim();
  const roleMatch = trimmed.match(/^(\w+)/);
  if (!roleMatch) return null;
  const role = roleMatch[1].toLowerCase();
  let rest = trimmed.slice(roleMatch[0].length);

  let name: string | undefined;
  const nameMatch = rest.match(/^\s*"((?:[^"\\]|\\.)*)"/) || rest.match(/^\s*'((?:[^'\\]|\\.)*)'/);
  if (nameMatch) {
    name = nameMatch[1];
    rest = rest.slice(nameMatch[0].length);
  }

  const attributes: Record<string, string | boolean | null> = {};
  for (const attrMatch of rest.matchAll(/\[([^\]]*)\]/g)) {
    for (const tok of attrMatch[1].split(/[\s,]+/).filter(Boolean)) {
      const eq = tok.indexOf('=');
      if (eq === -1) {
        attributes[tok.toLowerCase()] = true;
        continue;
      }
      attributes[tok.slice(0, eq).trim().toLowerCase()] = normalizeScalar(tok.slice(eq + 1));
    }
  }

  return { role, name, attributes };
};

const yamlItemToNode = (item: unknown): AriaNode | null => {
  if (typeof item === 'string') {
    const label = parseLabel(item);
    if (!label) return null;
    const node: AriaNode = { role: label.role, attributes: label.attributes, children: [] };
    if (label.name && label.name.trim() !== '') node.name = label.name.trim();
    return node;
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;

  const entries = Object.entries(item as Record<string, unknown>);
  if (entries.length === 0) return null;
  const [key, value] = entries[0];
  const label = parseLabel(key);
  if (!label) return null;
  const node: AriaNode = { role: label.role, attributes: label.attributes, children: [] };
  if (label.name && label.name.trim() !== '') node.name = label.name.trim();

  if (Array.isArray(value)) {
    node.children = value.map(yamlItemToNode).filter((n): n is AriaNode => n !== null);
    return node;
  }
  if (value === null || value === undefined) return node;
  const normalized = normalizeScalar(String(value));
  if (normalized !== '' && normalized !== undefined) node.value = normalized;
  return node;
};

const parseSnapshot = (snapshot: string | null): AriaNode[] => {
  if (!snapshot) return [];
  let parsed: unknown;
  try {
    parsed = parseYaml(snapshot);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map(yamlItemToNode).filter((n): n is AriaNode => n !== null);
};

// ─────────────────────────────────────────────────────────────────
// STEP 2 · Transforms: AriaNode[] → AriaNode[]
//   Each is a pure function. Compose by stacking calls in the public API.
// ─────────────────────────────────────────────────────────────────

// Dissolve <navigation> wrappers into their children.
const unwrapIgnored = (nodes: AriaNode[]): AriaNode[] =>
  nodes.flatMap((node) => {
    const children = unwrapIgnored(node.children);
    if (IGNORED_ROLES.has(node.role)) return children;
    return [{ ...node, children }];
  });

// Walk children to produce a synthetic label for naming icon-only buttons.
const summarizeChildren = (children: AriaNode[]): string =>
  children
    .map((child) => {
      let part = child.role;
      if (child.name) part += ` "${child.name}"`;
      const nested = summarizeChildren(child.children);
      if (nested) part += ` > ${nested}`;
      return part;
    })
    .join(', ');

// Set node.name = "{img "icon"}" for buttons/links that have no name but do have children.
// Recurses so nested buttons get named too. Uses ORIGINAL children for the summary, before pruning.
const nameIconButtons = (nodes: AriaNode[]): AriaNode[] =>
  nodes.map((node) => {
    const namedChildren = nameIconButtons(node.children);
    if (node.name) return { ...node, children: namedChildren };
    if (node.role !== 'button' && node.role !== 'link') return { ...node, children: namedChildren };
    if (node.children.length === 0) return { ...node, children: namedChildren };
    return { ...node, name: `{${summarizeChildren(node.children)}}`, children: namedChildren };
  });

// Drop containers that contribute nothing.
//   keepNamed=true → also keep named non-interactive nodes (e.g. headings, named text).
const dropEmpty = (nodes: AriaNode[], opts: { keepNamed?: boolean } = {}): AriaNode[] =>
  nodes.flatMap((node) => {
    const children = dropEmpty(node.children, opts);
    if (INTERACTIVE_ROLES.has(node.role)) return [{ ...node, children }];
    if (children.length > 0) return [{ ...node, children }];
    if (opts.keepNamed && (node.name || node.value !== undefined)) return [{ ...node, children }];
    return [];
  });

// Drop `text` children that repeat the parent's name.
const dropRepeatedText = (nodes: AriaNode[]): AriaNode[] =>
  nodes.map((node) => {
    const children = dropRepeatedText(node.children).filter((child) => child.role !== TEXT_ROLE || !node.name || String(child.value ?? '') !== node.name);
    return { ...node, children };
  });

// Drop a name that its children already spell out (row = its cells, cell = its link).
//   keepNamed=false → only interactive children count, the rest are dropped later by dropEmpty.
const dropDerivedNames = (nodes: AriaNode[], opts: { keepNamed?: boolean } = {}): AriaNode[] =>
  nodes.map((node) => {
    const children = dropDerivedNames(node.children, opts);
    if (!node.name || NAME_KEEPING_ROLES.has(node.role)) return { ...node, children };
    if (spelledText(node.children, opts) !== node.name) return { ...node, children };
    const { name, ...rest } = node;
    return { ...rest, children };
  });

const spelledText = (nodes: AriaNode[], opts: { keepNamed?: boolean }): string =>
  nodes
    .map((node) => {
      if (!opts.keepNamed && !INTERACTIVE_ROLES.has(node.role)) return spelledText(node.children, opts);
      if (node.name) return node.name;
      if (node.role === TEXT_ROLE && node.value) return String(node.value);
      return spelledText(node.children, opts);
    })
    .filter(Boolean)
    .join(' ');

// ─────────────────────────────────────────────────────────────────
// STEP 3 · Render: AriaNode[] → text or flat entries
// ─────────────────────────────────────────────────────────────────

// One-line representation of a node. Stable attr order so diff comparisons are deterministic.
const MAX_INLINE_VALUE = 400;

const formatNode = (node: AriaNode, offload?: ValueOffload): string => {
  let line = node.role;
  if (node.name?.trim()) line += ` "${node.name.trim()}"`;
  const attrStr = Object.keys(node.attributes)
    .sort()
    .map((k) => {
      const v = node.attributes[k];
      if (v === undefined || v === null || v === '') return '';
      if (v === true) return k;
      return `${k}=${v}`;
    })
    .filter(Boolean)
    .join(' ');
  if (attrStr) line += ` [${attrStr}]`;
  if (node.value !== undefined && node.value !== null) {
    const text = String(node.value).trim();
    if (text && text.length <= MAX_INLINE_VALUE) line += `: ${text}`;
    if (text && text.length > MAX_INLINE_VALUE) line += `: ${offloadValue(text, offload)}`;
  }
  return line;
};

const offloadValue = (text: string, offload?: ValueOffload): string => {
  const head = `${text.slice(0, MAX_INLINE_VALUE)}…`;
  const reference = offload?.(text);
  if (!reference) return `${head} (${text.length} chars, truncated)`;
  return `${head} (${text.length} chars) [Full Text: ${reference}]`;
};

// Group consecutive same-role siblings.  [a,a,b,a,a,a] → [[a,a],[b],[a,a,a]]
const groupByConsecutiveRole = (nodes: AriaNode[]): AriaNode[][] =>
  nodes.reduce<AriaNode[][]>((groups, node) => {
    const last = groups[groups.length - 1];
    if (last && last[0].role === node.role) {
      last.push(node);
      return groups;
    }
    groups.push([node]);
    return groups;
  }, []);

// Large group of same-role siblings → first N + "...M omitted..." marker + last N.
const collapseGroup = (group: AriaNode[], depth: number): RenderEntry[] => {
  if (group.length <= SIBLING_COLLAPSE_THRESHOLD) {
    return group.map((node) => ({ node }));
  }
  const keep = SIBLING_COLLAPSE_KEEP_EACH_SIDE;
  const omitted = group.length - keep * 2;
  const indent = '  '.repeat(depth);
  return [...group.slice(0, keep).map((node) => ({ node })), { placeholder: `${indent}- ...${omitted} similar "${group[0].role}" items omitted...` }, ...group.slice(-keep).map((node) => ({ node }))];
};

const collapseSiblingGroups = (nodes: AriaNode[], depth: number): RenderEntry[] => groupByConsecutiveRole(nodes).flatMap((group) => collapseGroup(group, depth));

// Tree → indented YAML text.
const renderTree = (nodes: AriaNode[], depth = 0, offload?: ValueOffload): string =>
  collapseSiblingGroups(nodes, depth)
    .map((entry) => {
      if ('placeholder' in entry) return entry.placeholder;
      const { node } = entry;
      const indent = '  '.repeat(depth);
      const head = `${indent}- ${formatNode(node, offload)}`;
      if (node.children.length === 0) return head;
      return `${head}:\n${renderTree(node.children, depth + 1, offload)}`;
    })
    .join('\n');

// Build the structured "entry" object for an interactive node, or null if not worth keeping.
const nodeToEntry = (node: AriaNode): Record<string, unknown> | null => {
  if (!INTERACTIVE_ROLES.has(node.role)) return null;
  const entry: Record<string, unknown> = { role: node.role };
  if (node.name?.trim()) entry.name = node.name.trim();
  if (node.value !== undefined && node.value !== null) {
    const text = String(node.value).trim();
    if (text) entry.value = node.value;
  }
  for (const [key, value] of Object.entries(node.attributes)) {
    if (value === undefined || value === null || value === '') continue;
    entry[key] = value;
  }
  const isButtonOrLink = node.role === 'button' || node.role === 'link';
  const hasContent = Object.keys(entry).length > 1;
  if (isButtonOrLink && !hasContent) {
    entry.unnamed = true;
    return entry;
  }
  if (!hasContent) return null;
  return entry;
};

// Walk tree, emit one FlatEntry per interactive node. Path is dotted index from root.
const flatten = (nodes: AriaNode[]): FlatEntry[] => {
  const collect = (node: AriaNode, path: string): FlatEntry[] => {
    const entry = nodeToEntry(node);
    const here: FlatEntry[] = entry ? [{ path, summary: formatNode(node), entry }] : [];
    const fromChildren = node.children.flatMap((child, i) => collect(child, `${path}.${i}`));
    return [...here, ...fromChildren];
  };
  return nodes.flatMap((node, i) => collect(node, String(i)));
};

// ─────────────────────────────────────────────────────────────────
// STEP 4 · Diff: FlatEntry[] × FlatEntry[] → text
// ─────────────────────────────────────────────────────────────────

const countBy = (items: string[]): Map<string, number> =>
  items.reduce((map, item) => {
    if (item === '') return map;
    map.set(item, (map.get(item) ?? 0) + 1);
    return map;
  }, new Map<string, number>());

// Bag-style diff: any summary appearing more in one bag than the other becomes added/removed.
const diffByCount = (before: Map<string, number>, after: Map<string, number>): { added: string[]; removed: string[] } => {
  const added: string[] = [];
  const removed: string[] = [];
  const all = new Set<string>([...before.keys(), ...after.keys()]);
  for (const summary of all) {
    const b = before.get(summary) ?? 0;
    const a = after.get(summary) ?? 0;
    for (let i = 0; i < a - b; i += 1) added.push(summary);
    for (let i = 0; i < b - a; i += 1) removed.push(summary);
  }
  return { added, removed };
};

// When the same path has a different summary AND the per-summary totals haven't shifted,
// treat it as a rename (one add + one remove). Catches "button text changed" cases that
// the count-based diff would miss.
const detectRenames = (prev: FlatEntry[], curr: FlatEntry[], prevTotals: Map<string, number>, currTotals: Map<string, number>): { added: string[]; removed: string[] } => {
  const added: string[] = [];
  const removed: string[] = [];
  const prevByPath = new Map(prev.map((e) => [e.path, e.summary]));
  const currByPath = new Map(curr.map((e) => [e.path, e.summary]));

  for (const [path, beforeSummary] of prevByPath) {
    const afterSummary = currByPath.get(path);
    if (!afterSummary || afterSummary === beforeSummary) continue;
    const totalsAfter = (currTotals.get(afterSummary) ?? 0) === (prevTotals.get(afterSummary) ?? 0);
    const totalsBefore = (currTotals.get(beforeSummary) ?? 0) === (prevTotals.get(beforeSummary) ?? 0);
    if (!totalsAfter || !totalsBefore) continue;
    const beforeElsewhere = curr.some((e) => e.path !== path && e.summary === beforeSummary);
    const afterElsewhere = prev.some((e) => e.path !== path && e.summary === afterSummary);
    if (beforeElsewhere && afterElsewhere) continue;
    added.push(afterSummary);
    removed.push(beforeSummary);
  }
  return { added, removed };
};

// Interactive controls keep a stable role+name across a state flip; only an ARIA state
// attribute changes. Report those flips on their own line so the model always sees
// "now checked / now collapsed", in both directions, regardless of other page churn.
const STATE_WORDS: Record<string, { on: string; off: string }> = {
  checked: { on: 'checked', off: 'unchecked' },
  selected: { on: 'selected', off: 'unselected' },
  pressed: { on: 'pressed', off: 'unpressed' },
  expanded: { on: 'expanded', off: 'collapsed' },
};
const STATE_ATTRS = Object.keys(STATE_WORDS);

const stateWord = (attr: string, value: unknown): string => {
  if (attr === 'checked' && value === 'mixed') return 'partially checked';
  const words = STATE_WORDS[attr];
  if (value === true || value === 'true') return words.on;
  return words.off;
};

// Pair entries by path; when role and name match but a state attr differs, it's a toggle.
const detectToggles = (prev: FlatEntry[], curr: FlatEntry[]): { toggled: string[]; togglePaths: Set<string> } => {
  const toggled: string[] = [];
  const togglePaths = new Set<string>();
  const currByPath = new Map(curr.map((e) => [e.path, e]));

  for (const before of prev) {
    const after = currByPath.get(before.path);
    if (!after) continue;
    if (before.entry.role !== after.entry.role) continue;
    if (before.entry.name !== after.entry.name) continue;

    const transitions: string[] = [];
    for (const attr of STATE_ATTRS) {
      const was = stateWord(attr, before.entry[attr]);
      const now = stateWord(attr, after.entry[attr]);
      if (was === now) continue;
      transitions.push(`${was} -> ${now}`);
    }
    if (transitions.length === 0) continue;

    togglePaths.add(before.path);
    let label = String(after.entry.role);
    const name = after.entry.name;
    if (typeof name === 'string' && name.trim()) label += ` "${name.trim()}"`;
    toggled.push(`${label}: ${transitions.join(', ')}`);
  }
  return { toggled, togglePaths };
};

const detectValueChanges = (prev: FlatEntry[], curr: FlatEntry[]): { typed: string[]; typedPaths: Set<string> } => {
  const typed: string[] = [];
  const typedPaths = new Set<string>();
  const currByPath = new Map(curr.map((e) => [e.path, e]));

  for (const before of prev) {
    const after = currByPath.get(before.path);
    if (!after) continue;
    if (before.entry.role !== after.entry.role) continue;
    if (before.entry.name !== after.entry.name) continue;

    const was = valueWord(before.entry.value);
    const now = valueWord(after.entry.value);
    if (was === now) continue;

    typedPaths.add(before.path);
    let label = String(after.entry.role);
    const name = after.entry.name;
    if (typeof name === 'string' && name.trim()) label += ` "${name.trim()}"`;
    typed.push(`${label}: ${was} -> ${now}`);
  }
  return { typed, typedPaths };
};

const VALUE_EXCERPT = 60;

const valueWord = (value: unknown): string => {
  if (value === undefined || value === null) return 'empty';
  const text = String(value).trim();
  if (!text) return 'empty';
  if (text.length <= VALUE_EXCERPT) return JSON.stringify(text);
  return `${JSON.stringify(text.slice(0, VALUE_EXCERPT))}… (${text.length} chars)`;
};

const TOP_DIFF_ITEMS = 10;

const formatDiffSection = (label: string, items: string[]): string[] => {
  const summary = countBy(items);
  if (summary.size === 0) return [`  ${label}: []`];

  const ordered = Array.from(summary.entries());
  const top = ordered.slice(0, TOP_DIFF_ITEMS);
  const rest = ordered.slice(TOP_DIFF_ITEMS);

  const lines = [`  ${label}:`];
  for (const [item, count] of top) {
    let suffix = '';
    if (count > 1) suffix = ` (x${count})`;
    lines.push(`    - ${item}${suffix}`);
  }
  if (rest.length > 0) {
    let restTotal = 0;
    for (const [, count] of rest) restTotal += count;
    lines.push(`    + ${restTotal} more interactive elements`);
  }
  return lines;
};

const formatDiff = (added: string[], removed: string[], toggled: string[], typed: string[] = []): string | null => {
  if (added.length === 0 && removed.length === 0 && toggled.length === 0 && typed.length === 0) return null;
  const sections = ['ariaDiff:'];
  if (typed.length > 0) {
    sections.push('  typed:');
    for (const line of typed) sections.push(`    - ${line}`);
  }
  if (toggled.length > 0) {
    sections.push('  toggled:');
    for (const line of toggled) sections.push(`    - ${line}`);
  }
  sections.push(...formatDiffSection('added', added), ...formatDiffSection('removed', removed));
  return sections.join('\n');
};

// ─────────────────────────────────────────────────────────────────
// Focus area detection (separate concern; consumes pipeline output)
// ─────────────────────────────────────────────────────────────────

export interface FocusAreaResult {
  type: 'modal' | null;
  name: string | null;
}

const findDialogOrModal = (nodes: AriaNode[]): FocusAreaResult | null => {
  let topmost: FocusAreaResult | null = null;
  for (const node of nodes) {
    if (node.role === 'dialog' || node.role === 'alertdialog' || node.attributes.modal === true || node.attributes.modal === 'true') {
      topmost = { type: 'modal', name: node.name || null };
    }
    const child = findDialogOrModal(node.children);
    if (child) topmost = child;
  }
  return topmost;
};

// ─────────────────────────────────────────────────────────────────
// Public API — pipelines composed visibly, top-to-bottom
// ─────────────────────────────────────────────────────────────────

export type ValueOffload = (value: string) => string | undefined;

export const compactAriaSnapshot = (snapshot: string | null, keepNamed = false, offload?: ValueOffload): string => {
  if (!snapshot) return '';
  let tree = parseSnapshot(snapshot);
  tree = unwrapIgnored(tree);
  tree = dropRepeatedText(tree);
  tree = dropDerivedNames(tree, { keepNamed });
  tree = nameIconButtons(tree);
  tree = dropEmpty(tree, { keepNamed });
  return renderTree(tree, 0, offload);
};

export const diffAriaSnapshots = (previous: string | null, current: string | null): AriaDiff => {
  const flat = (snap: string | null): FlatEntry[] => {
    let tree = parseSnapshot(snap);
    tree = unwrapIgnored(tree);
    tree = nameIconButtons(tree);
    tree = dropEmpty(tree);
    return flatten(tree);
  };
  const prevAll = flat(previous);
  const currAll = flat(current);
  const { toggled, togglePaths } = detectToggles(prevAll, currAll);
  const { typed, typedPaths } = detectValueChanges(prevAll, currAll);
  const skip = (entry: FlatEntry) => togglePaths.has(entry.path) || typedPaths.has(entry.path);
  const prev = prevAll.filter((e) => !skip(e));
  const curr = currAll.filter((e) => !skip(e));
  const prevTotals = countBy(prev.map((e) => e.summary));
  const currTotals = countBy(curr.map((e) => e.summary));
  const byCount = diffByCount(prevTotals, currTotals);
  const renames = detectRenames(prev, curr, prevTotals, currTotals);
  const added = [...byCount.added, ...renames.added];
  const removed = [...byCount.removed, ...renames.removed];
  return {
    text: formatDiff(added, removed, toggled, typed),
    count: added.length + removed.length + toggled.length + typed.length,
    added: added.length,
    removed: removed.length,
  };
};

export const detectFocusArea = (snapshot: string | null): FocusAreaResult => {
  let tree = parseSnapshot(snapshot);
  tree = unwrapIgnored(tree);
  tree = dropEmpty(tree, { keepNamed: true });

  return findDialogOrModal(tree) ?? { type: null, name: null };
};

export const collectInteractiveNodes = (snapshot: string | null): Array<Record<string, unknown>> => {
  let tree = parseSnapshot(snapshot);
  tree = unwrapIgnored(tree);
  tree = nameIconButtons(tree);
  tree = dropEmpty(tree);
  return flatten(tree).map((e) => e.entry);
};

const TEMPLATE_CHROME_ROLES = new Set(['banner', 'navigation', 'contentinfo', 'complementary']);

const dropChrome = (nodes: AriaNode[]): AriaNode[] =>
  nodes.flatMap((node) => {
    if (TEMPLATE_CHROME_ROLES.has(node.role)) return [];
    return [{ ...node, children: dropChrome(node.children) }];
  });

const collectRolePaths = (nodes: AriaNode[], prefix: string, into: Set<string>): void => {
  for (const node of nodes) {
    if (node.role === TEXT_ROLE) continue;
    const path = prefix ? `${prefix}/${node.role}` : node.role;
    into.add(path);
    collectRolePaths(node.children, path, into);
  }
};

export const countAriaRoles = (snapshot: string | null): Record<string, number> => {
  const counts: Record<string, number> = Object.fromEntries(ARIA_ROLES.map((role) => [role, 0]));
  const visit = (nodes: AriaNode[]) => {
    for (const node of nodes) {
      if (node.role !== TEXT_ROLE) counts[node.role] = (counts[node.role] || 0) + 1;
      visit(node.children);
    }
  };
  visit(parseSnapshot(snapshot));
  return counts;
};

export const ariaNamesByRole = (snapshot: string | null): Record<string, string[]> => {
  const names: Record<string, string[]> = Object.fromEntries(ARIA_ROLES.map((role) => [role, []]));
  const visit = (nodes: AriaNode[]) => {
    for (const node of nodes) {
      if (node.role !== TEXT_ROLE && node.name) (names[node.role] ||= []).push(node.name);
      visit(node.children);
    }
  };
  visit(parseSnapshot(snapshot));
  return names;
};

export const ariaChanges = (previous: string | null, current: string | null): { added: AriaElement[]; removed: AriaElement[] } => {
  const named = (snapshot: string | null) => {
    const found = new Map<string, AriaElement>();
    const visit = (nodes: AriaNode[]) => {
      for (const node of nodes) {
        if (node.role !== TEXT_ROLE && node.name) found.set(JSON.stringify([node.role, node.name]), { role: node.role, name: node.name });
        visit(node.children);
      }
    };
    visit(parseSnapshot(snapshot));
    return found;
  };
  const before = named(previous);
  const after = named(current);
  return {
    added: [...after].filter(([key]) => !before.has(key)).map(([, element]) => element),
    removed: [...before].filter(([key]) => !after.has(key)).map(([, element]) => element),
  };
};

export const ariaTemplateSignature = (snapshot: string | null): Set<string> => {
  const paths = new Set<string>();
  collectRolePaths(dropChrome(parseSnapshot(snapshot)), '', paths);
  return paths;
};

// ─────────────────────────────────────────────────────────────────
// Standalone helpers (regex on raw strings — not part of the pipeline)
// ─────────────────────────────────────────────────────────────────

export function parseAriaLocator(ariaStr: string): { role: string; text: string } | null {
  const trimmed = ariaStr.trim();
  if (trimmed === '-' || trimmed === '' || trimmed === '"-"') return null;

  const match = trimmed.match(/\{\s*["']?role["']?\s*:\s*['"]([^'"]+)['"]\s*,\s*["']?(?:text|name)["']?\s*:\s*['"]([^'"]*)['"]\s*\}/);
  if (!match) return null;

  return { role: match[1], text: match[2] };
}

export const LARGE_ARIA_CHANGE_THRESHOLD = 50;

const ARIA_ROLES = [
  'alert',
  'alertdialog',
  'application',
  'article',
  'banner',
  'blockquote',
  'button',
  'caption',
  'cell',
  'checkbox',
  'code',
  'columnheader',
  'combobox',
  'complementary',
  'contentinfo',
  'definition',
  'deletion',
  'dialog',
  'directory',
  'document',
  'emphasis',
  'feed',
  'figure',
  'form',
  'generic',
  'grid',
  'gridcell',
  'group',
  'heading',
  'img',
  'insertion',
  'link',
  'list',
  'listbox',
  'listitem',
  'log',
  'main',
  'marquee',
  'math',
  'meter',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'navigation',
  'none',
  'note',
  'option',
  'paragraph',
  'presentation',
  'progressbar',
  'radio',
  'radiogroup',
  'region',
  'row',
  'rowgroup',
  'rowheader',
  'scrollbar',
  'search',
  'searchbox',
  'separator',
  'slider',
  'spinbutton',
  'status',
  'strong',
  'subscript',
  'superscript',
  'switch',
  'tab',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'textbox',
  'time',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid',
  'treeitem',
];

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

export interface AriaElement {
  role: string;
  name: string;
}

export interface AriaDiff {
  text: string | null;
  count: number;
  added: number;
  removed: number;
}

type AriaNode = {
  role: string;
  name?: string;
  value?: string | boolean | null;
  attributes: Record<string, string | boolean | null>;
  children: AriaNode[];
};

type RenderEntry = { node: AriaNode } | { placeholder: string };

type FlatEntry = {
  path: string;
  summary: string;
  entry: Record<string, unknown>;
};
