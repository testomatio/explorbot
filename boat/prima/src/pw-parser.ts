import { CAPTION_KEY, captionHtml, clearCaption } from '../../../src/utils/screencast.ts';
import { VideoPreset } from './video/video-preset.ts';

const FUNCTION_SHAPE = /^(async\s+)?(function\b|\()/;

export function isFunctionExpression(expr: string): { valid: boolean; error?: string } {
  const trimmed = expr.trim();
  if (!trimmed) return { valid: false, error: 'empty expression; pass a function like ({ page }) => ...' };
  if (!FUNCTION_SHAPE.test(trimmed)) return { valid: false, error: 'expression must be a function like ({ page }) => ... destructuring the playwright objects it needs' };
  try {
    new Function(`return (${trimmed})`);
  } catch (e) {
    return { valid: false, error: `not a valid function expression: ${(e as Error).message}` };
  }
  return { valid: true };
}

/** The function gets the Playwright objects and caption(text), which shows a caption over the page until the next one; caption('') takes it away. The page keeps the caption shown, so the command takes it away once its recording has stopped */
export function toCodeceptWrapper(expr: string): string {
  const css = Object.entries(VideoPreset.load('evidence').settings.caption.css || {})
    .map(([name, value]) => `${name}:${value}`)
    .join(';');
  const shown = `playwright.page['${CAPTION_KEY}']`;
  const caption = `const caption = async (text) => { await (${clearCaption.toString()})(playwright.page, '${CAPTION_KEY}'); if (text) ${shown} = await playwright.page.screencast.showOverlay((${captionHtml.toString()})(String(text), ${JSON.stringify(css)})); };`;
  return `return I.usePlaywrightTo('pw', async (playwright) => { ${caption} return (${expr.trim()})(Object.assign(Object.create(playwright), { caption })); })`;
}

export function takePwValue(held: unknown): string | undefined {
  if (held === undefined || held === null) return undefined;
  if (typeof held === 'string') return held;
  try {
    return JSON.stringify(held, null, 2);
  } catch {
    return String(held);
  }
}
