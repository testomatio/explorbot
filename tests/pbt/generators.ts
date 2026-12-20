import * as fc from 'fast-check';

const numRuns = Number(process.env.PBT_RUNS ?? 100);
if (!Number.isSafeInteger(numRuns) || numRuns < 1) throw new Error('PBT_RUNS must be a positive integer');
const options: fc.GlobalParameters = { numRuns };
if (process.env.PBT_SEED) {
  const seed = Number(process.env.PBT_SEED);
  if (!Number.isSafeInteger(seed)) throw new Error('PBT_SEED must be an integer');
  options.seed = seed;
}
fc.configureGlobal(options);

export { fc };
export const word = fc.stringMatching(/^[a-z]{1,12}$/);
export const label = fc.tuple(word, fc.constantFrom('', ' Київ', ' 東京', ' 🚀', ' café', ' 42')).map((parts) => parts.join(''));
export const route = fc.tuple(word, word).map(([a, b]) => `/${a}/${b}`);
export const url = fc.tuple(route, fc.constantFrom('', '?sort=asc', '#details', '?q=%26#top')).map((parts) => parts.join(''));
export const controls = fc.array(fc.record({ role: fc.constantFrom('button', 'link', 'checkbox'), name: label }), { minLength: 1, maxLength: 12 });
