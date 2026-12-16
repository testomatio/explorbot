import { store } from 'codeceptjs';

export function locateContainersByContent(helper: any): void {
  const locate = helper._locate.bind(helper);

  helper._locate = async (locator: any) => {
    const found = await locate(locator);
    if (found.length || !store.visibleLocator) return found;

    store.visibleLocator = false;
    const candidates = await locate(locator).finally(() => {
      store.visibleLocator = true;
    });

    const containers: any[] = [];
    for (const element of candidates) {
      if (!(await element.evaluate(showsContentOutsideOwnBox).catch(() => false))) continue;
      element.isVisible = async () => true;
      containers.push(element);
    }
    return containers;
  };
}

function showsContentOutsideOwnBox(element: Element): boolean {
  const shows = (node: Element): boolean => {
    const style = getComputedStyle(node);
    if (style.display === 'none') return false;
    const box = node.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) return style.visibility === 'visible';
    if (style.display !== 'contents' && style.overflow !== 'visible') return false;
    return [...node.children].some(shows);
  };
  return shows(element);
}
