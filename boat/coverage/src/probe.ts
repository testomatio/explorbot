import type { Box, CoverageAction } from './schema.ts';

import { HTML_INTERACTIVE_ROLES, HTML_SELECTORS } from '../../../src/utils/html.ts';

export const COVERAGE_BINDING = '__explorbotCoverageHit';

export const COVERAGE_PROBE_OPTIONS: CoverageProbeOptions = {
  binding: COVERAGE_BINDING,
  buttonTypes: ['submit', 'button', 'reset', 'image'],
  controls: [HTML_SELECTORS.interactiveControl, ...[...HTML_INTERACTIVE_ROLES].map((role) => `[role="${role}"]`), 'summary', '[contenteditable=""]', '[contenteditable="true"]'].join(', '),
  maxText: 80,
};

export function coverageProbe(options: CoverageProbeOptions): PageSnapshot | null {
  const host = window as any;
  host.__explorbotCoverage ||= install();
  if (!options.snapshot) return null;
  return host.__explorbotCoverage.snapshot();

  function install() {
    const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
    const FIXED = 'nav, [role="navigation"], [role="menu"], [role="menubar"], [role="tablist"], [role="toolbar"], [role="banner"]';
    const TABLE_ROW = 'tbody tr, table > tr, [role="row"]';
    const ROW = `${TABLE_ROW}, li, [role="listitem"], article, [role="article"]`;
    const LANDMARKS: [string, string][] = [
      ['nav, [role="navigation"]', 'navigation'],
      ['[role="banner"], header', 'banner'],
      ['[role="contentinfo"], footer', 'footer'],
      ['aside, [role="complementary"]', 'sidebar'],
      ['main, [role="main"]', 'main'],
    ];
    const TOGGLE_TYPES = ['checkbox', 'radio'];
    const MIN_ROWS = 3;
    let names = new WeakMap<Element, string>();
    let lastClick: { target: Element | null; at: number; trusted: boolean } = { target: null, at: 0, trusted: false };
    const editing = new WeakSet<Element>();

    const clean = (value: string | null | undefined) => (value || '').replace(/\s+/g, ' ').trim().slice(0, options.maxText);
    const comparable = (value: string) => value.replace(/[\d\s]+/g, '');
    const typeOf = (el: Element) => (el.getAttribute('type') || '').toLowerCase();
    const isTextField = (el: Element) =>
      el.matches('textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"], [role="slider"]') || (el.tagName === 'INPUT' && ![...options.buttonTypes, ...TOGGLE_TYPES].includes(typeOf(el)));

    const up = (el: Element): Element | null => {
      if (el.parentElement) return el.parentElement;
      const root = el.getRootNode();
      if (root instanceof ShadowRoot) return root.host;
      return null;
    };

    const closest = (el: Element, selector: string): Element | null => {
      for (let node: Element | null = el; node; node = up(node)) {
        if (node.matches(selector)) return node;
      }
      return null;
    };

    const labelText = (label: Element) => {
      const copy = label.cloneNode(true) as Element;
      for (const field of copy.querySelectorAll('select, textarea, input, button, script, style')) field.remove();
      return clean(copy.textContent);
    };

    const readName = (el: Element): string => {
      const labelledBy = (el.getAttribute('aria-labelledby') || '')
        .split(' ')
        .map((id) => id && document.getElementById(id)?.textContent)
        .join(' ');
      if (clean(labelledBy)) return clean(labelledBy);
      if (clean(el.getAttribute('aria-label'))) return clean(el.getAttribute('aria-label'));
      const labels = [...((el as HTMLInputElement).labels || [])].map(labelText).filter(Boolean);
      if (labels.length) return clean(labels.join(' '));
      if (el.tagName === 'INPUT' && options.buttonTypes.includes(typeOf(el))) return clean((el as HTMLInputElement).value || el.getAttribute('alt') || typeOf(el));
      if (!isTextField(el)) {
        const text = clean((el as HTMLElement).innerText ?? el.textContent);
        if (text) return text;
        const picture = el.querySelector('img[alt], svg title, [aria-label], [title]');
        const caption = clean(picture?.getAttribute('alt') || picture?.getAttribute('aria-label') || picture?.getAttribute('title') || picture?.textContent);
        if (caption) return caption;
      }
      return clean(el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('aria-placeholder'));
    };

    const nameOf = (el: Element): string => {
      const known = names.get(el);
      if (known !== undefined) return known;
      const name = readName(el);
      names.set(el, name);
      return name;
    };

    const headingIn = (root: ParentNode, selector: string) => {
      for (const heading of root.querySelectorAll(selector)) {
        if ((heading as HTMLElement).checkVisibility?.() !== false && clean(heading.textContent)) return clean(heading.textContent);
      }
      return '';
    };

    const dialogName = (dialog: Element) => clean(dialog.getAttribute('aria-label')) || clean(document.getElementById(dialog.getAttribute('aria-labelledby') || '')?.textContent) || headingIn(dialog, 'h1, h2, h3, h4, [role="heading"]');

    const areaOf = (el: Element): string => {
      const dialog = closest(el, DIALOG);
      if (dialog) return `dialog ${dialogName(dialog)}`.trim();
      for (const [selector, area] of LANDMARKS) {
        const landmark = closest(el, selector);
        if (!landmark) continue;
        const sectional = landmark.matches('header, footer') && up(landmark) && closest(up(landmark)!, 'main, article, section, aside, [role="main"]');
        if (sectional) continue;
        return `${area} ${clean(landmark.getAttribute('aria-label'))}`.trim();
      }
      return '';
    };

    const kindOf = (el: Element) => el.getAttribute('role') || `${el.tagName.toLowerCase()}${typeOf(el)}`;
    const peersOf = (item: Element) => [...(item.parentElement?.children || [])].filter((peer) => peer !== item && peer.tagName === item.tagName);

    const rowSlot = (el: Element): string | undefined => {
      if (el.matches('[role="option"], [role="treeitem"]')) return kindOf(el);
      if (isTextField(el) || closest(el, FIXED)) return undefined;
      if (!el.matches(options.controls)) {
        const alike = peersOf(el).filter((peer) => peer.classList[0] === el.classList[0]);
        if (alike.length + 1 >= MIN_ROWS) return 'item';
      }
      const item = closest(el, ROW);
      if (!item) return undefined;
      const peers = peersOf(item);
      if (!item.matches(TABLE_ROW) && peers.length + 1 < MIN_ROWS) return undefined;
      const name = nameOf(el);
      if (item !== el && comparable(clean(item.textContent)) === comparable(name)) return undefined;
      const sameKind = (root: Element) => [...root.querySelectorAll(options.controls)].filter((control) => kindOf(control) === kindOf(el));
      if (peers.slice(0, MIN_ROWS).some((peer) => sameKind(peer).some((control) => nameOf(control) === name))) return undefined;
      return `${kindOf(el)} ${sameKind(item).indexOf(el) + 1}`;
    };

    const isCovered = (el: Element, left: number, top: number, right: number, bottom: number): boolean => {
      const [x, y] = [(left + right) / 2, (top + bottom) / 2];
      let hit = document.elementFromPoint(x, y);
      while (hit?.shadowRoot?.elementFromPoint(x, y) && hit.shadowRoot.elementFromPoint(x, y) !== hit) hit = hit.shadowRoot.elementFromPoint(x, y);

      const around = new Set<Element>();
      for (let node = up(el); node; node = up(node)) around.add(node);
      let cover: Element | null = null;
      for (let node = hit; node && !around.has(node); node = up(node)) {
        if (node === el) return false;
        cover = node;
      }
      if (!cover) return false;
      if (cover.matches(':modal')) return true;
      const layer = cover.getBoundingClientRect();
      return layer.width * layer.height > (right - left) * (bottom - top) * 2;
    };

    const boxOf = (el: Element): Box | null => {
      let rect = el.getBoundingClientRect();
      const label = (el as HTMLInputElement).labels?.[0];
      if (label && rect.width * rect.height < 16) rect = label.getBoundingClientRect();
      let [left, top, right, bottom] = [rect.left, rect.top, rect.right, rect.bottom];
      for (let node = up(el); node && node !== document.body && node !== document.documentElement; node = up(node)) {
        const style = getComputedStyle(node);
        if (style.position === 'fixed') break;
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const clip = node.getBoundingClientRect();
        left = Math.max(left, clip.left);
        top = Math.max(top, clip.top);
        right = Math.min(right, clip.right);
        bottom = Math.min(bottom, clip.bottom);
      }
      if (right - left < 2 || bottom - top < 2) return null;
      if (isCovered(el, left, top, right, bottom)) return null;
      return [left + scrollX, top + scrollY, right - left, bottom - top].map(Math.round) as Box;
    };

    const describe = (el: Element): RawCoverageElement => {
      const raw: RawCoverageElement = { tag: el.tagName.toLowerCase(), name: nameOf(el), area: areaOf(el) };
      const role = el.getAttribute('role');
      if (role) raw.role = role;
      if (typeOf(el)) raw.type = typeOf(el);
      if (el.tagName === 'A') raw.href = (el as HTMLAnchorElement).href;
      if (el.matches(':disabled, [aria-disabled="true"]')) raw.disabled = true;
      if (!raw.name) raw.hint = clean(el.getAttribute('data-testid') || el.getAttribute('name') || el.id || el.querySelector('[class]')?.getAttribute('class') || el.getAttribute('class'));
      const row = rowSlot(el);
      if (row) raw.row = row;
      return raw;
    };

    const isClickable = (el: Element): boolean => {
      if (el.tagName === 'LABEL' || el === document.body || el === document.documentElement) return false;
      if (getComputedStyle(el).cursor !== 'pointer') return false;
      const parent = up(el);
      if (parent && getComputedStyle(parent).cursor === 'pointer') return false;
      if (closest(el, `${options.controls}, label`)) return false;
      const inner = [...el.querySelectorAll(options.controls)];
      return !inner.some((control) => nameOf(control) === nameOf(el));
    };

    const isListed = (el: Element): boolean => {
      if (el.closest('[data-explorbot-annotation]')) return false;
      if (el.matches(options.controls)) return typeOf(el) !== 'hidden' || el.tagName !== 'INPUT';
      return isClickable(el);
    };

    const collect = (root: Document | ShadowRoot, found: Element[]): Element[] => {
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) collect(el.shadowRoot, found);
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        if ((el as HTMLElement).checkVisibility?.({ visibilityProperty: true } as any) === false) continue;
        if (isListed(el)) found.push(el);
      }
      return found;
    };

    const targetOf = (event: Event): Element | null => {
      let node = event.composedPath()[0] as Node | null;
      if (node && node.nodeType !== Node.ELEMENT_NODE) node = node.parentNode;
      if (!(node instanceof Element)) return null;
      const label = closest(node, 'label') as HTMLLabelElement | null;
      if (label?.control && !closest(node, options.controls)) return label.control;
      const control = closest(node, options.controls);
      if (control) return control;
      for (let el: Element | null = node; el; el = up(el)) {
        if (isClickable(el)) return el;
      }
      return null;
    };

    const report = (action: CoverageAction, el: Element | null) => {
      if (!el) return;
      names = new WeakMap();
      host[options.binding]?.({ action, url: location.href, element: describe(el) })?.catch?.(() => {});
    };

    const onClick = (event: Event) => {
      const target = targetOf(event);
      const echo = performance.now() - lastClick.at < 100 && (target === lastClick.target || (lastClick.trusted && !event.isTrusted));
      if (echo) return;
      lastClick = { target, at: performance.now(), trusted: event.isTrusted };
      report('click', target);
    };

    const onEdit = (event: Event) => {
      const field = event.composedPath()[0] as Element;
      if (!(field instanceof Element) || TOGGLE_TYPES.includes(typeOf(field))) return;
      const known = editing.has(field);
      if (event.type === 'input') editing.add(field);
      if (event.type === 'change') editing.delete(field);
      if (known) return;
      if (field.tagName === 'SELECT') return report('select', field);
      if (typeOf(field) === 'file') return report('upload', field);
      report('fill', closest(field, options.controls));
    };

    addEventListener('click', onClick, true);
    addEventListener('input', onEdit, true);
    addEventListener('change', onEdit, true);
    addEventListener('focusout', (event) => editing.delete(event.composedPath()[0] as Element), true);

    return {
      describe: (el: Element) => {
        names = new WeakMap();
        const control = closest(el, options.controls);
        if (!control) return null;
        return describe(control);
      },
      snapshot: (): PageSnapshot => {
        names = new WeakMap();
        const dialog = [...document.querySelectorAll(DIALOG)].reverse().find((el) => (el as HTMLElement).checkVisibility?.({ visibilityProperty: true } as any) !== false && el.getBoundingClientRect().height > 0);
        const snapshot: PageSnapshot = {
          url: location.href,
          title: clean(document.title),
          h1: headingIn(document, 'h1'),
          size: [Math.max(document.documentElement.scrollWidth, innerWidth), Math.max(document.documentElement.scrollHeight, innerHeight)],
          annotated: !!document.querySelector('[data-explorbot-annotation]'),
          elements: collect(document, []).map((el) => ({ ...describe(el), box: boxOf(el) })),
        };
        if (dialog) snapshot.dialog = dialogName(dialog) || 'dialog';
        return snapshot;
      },
    };
  }
}

interface CoverageProbeOptions {
  binding: string;
  buttonTypes: string[];
  controls: string;
  maxText: number;
  snapshot?: boolean;
}

export interface RawCoverageElement {
  tag: string;
  role?: string;
  type?: string;
  name: string;
  hint?: string;
  area: string;
  href?: string;
  row?: string;
  disabled?: boolean;
  box?: Box | null;
}

export interface PageSnapshot {
  url: string;
  title: string;
  h1: string;
  dialog?: string;
  size: [width: number, height: number];
  annotated: boolean;
  elements: RawCoverageElement[];
}
