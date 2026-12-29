import { describe, expect, test } from 'bun:test';
import { isFunctionExpression, toCodeceptWrapper } from '../src/pw-parser.ts';
import { VideoPreset } from '../src/video/video-preset.ts';

describe('isFunctionExpression', () => {
  test.each([
    "({ page }) => page.click('text=Login')",
    "async ({ page }) => { await page.fill('#email', 'user@example.com'); await page.keyboard.press('Enter'); }",
    '({ browserContext }) => browserContext.clearCookies()',
    '({ page, browser }) => browser.version()',
    'function ({ page }) { return page.title() }',
  ])('accepts %s', (expr) => {
    expect(isFunctionExpression(expr).valid).toBe(true);
  });

  test.each(["page.click('text=Login')", "({ page }) => page.click('a'", 'just some text', ''])('rejects %s', (expr) => {
    const result = isFunctionExpression(expr);
    expect(result.valid).toBe(false);
    expect(result.error).toBeTruthy();
  });
});

describe('toCodeceptWrapper', () => {
  test('calls the function from an async wrapper the native helper API accepts', () => {
    const code = toCodeceptWrapper("({ page }) => page.click('text=Login')");
    expect(code).toStartWith("return I.usePlaywrightTo('pw', async (playwright) =>");
    expect(code).toContain("(({ page }) => page.click('text=Login'))(Object.assign(Object.create(playwright), { caption }))");
  });

  test('gives the function a caption that is drawn as a dark plate', () => {
    const code = toCodeceptWrapper('({ caption }) => caption("Open the cart")');
    expect(code).toContain('const caption = async (text)');
    expect(code).toContain(VideoPreset.load('evidence').settings.caption.css!.background);
  });

  test('returns the expression result so the caller can read it', () => {
    expect(toCodeceptWrapper('({ page }) => page.title()')).toStartWith('return ');
  });

  test('keeps an already async function callable', () => {
    const code = toCodeceptWrapper("async ({ page }) => { await page.click('text=Login') }");
    expect(code).toContain("async ({ page }) => { await page.click('text=Login') }");
    expect(code).toStartWith("return I.usePlaywrightTo('pw', async (playwright) =>");
  });
});
