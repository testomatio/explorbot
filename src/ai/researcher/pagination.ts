import type Explorer from '../../explorer.ts';
import { mdq } from '../../utils/markdown-query.ts';
import { type PaginationStrategy, hasNewRows, measureList, scrollList } from '../../utils/pagination.ts';
import { type Constructor, debugLog } from './mixin.ts';
import { extractPaginationFromBlockquote, parseDataSections, parseResearchSections } from './parser.ts';
import type { ResearchResult } from './research-result.ts';

export function WithPagination<T extends Constructor>(Base: T) {
  return class extends Base {
    declare explorer: Explorer;

    async detectPagination(result: ResearchResult): Promise<void> {
      const sections = [...parseResearchSections(result.text), ...parseDataSections(result.text)];

      for (const section of sections) {
        const css = section.containerCss;
        if (!css) continue;
        if (extractPaginationFromBlockquote(section.rawMarkdown)) continue;

        const strategy = await this.probeSection(css);
        if (!strategy) continue;

        this.recordPagination(result, section.name, strategy);
        debugLog(`Pagination in "${section.name}": ${strategy}`);
      }
    }

    async describePageList(): Promise<string> {
      const longest = await measureList(this.explorer);
      if (!longest?.listItems) return '';

      const size = `The longest list on the page shows ${longest.listItems} items`;
      if (longest.hasPagingControls) return `${size}. It has paging controls, the rest is on other pages.`;
      if (!longest.listCut) return `${size}, all of them in the visible area.`;

      const before = await measureList(this.explorer, longest.list);
      const after = before && (await scrollList(this.explorer, before));
      if (!before || !after) return `${size}. It could not be scrolled, so the rows shown cannot settle what the whole list holds.`;
      if (hasNewRows(before, after)) return `${size} and loads more as it is scrolled.`;
      if (after.firstItem !== before.firstItem || after.lastItem !== before.lastItem) return `${size}. Its rows change while it is scrolled, so the rows shown cannot settle what the whole list holds.`;
      return `${size}. Scrolling through it added nothing.`;
    }

    private async probeSection(css: string): Promise<PaginationStrategy | null> {
      const before = await measureList(this.explorer, css);
      if (!before) return null;
      if (before.hasPagingControls) return 'controls';
      if (before.isFeed) return 'infinite';
      if (!before.scrolls && !before.listCut) return null;

      const after = await scrollList(this.explorer, before);
      if (!hasNewRows(before, after)) return null;
      return 'infinite';
    }

    private recordPagination(result: ResearchResult, name: string, strategy: PaginationStrategy): void {
      const escaped = name.replace(/"/g, '\\"');
      let sectionQuery = mdq(result.text).query(`section2(~"${escaped}")`);
      if (sectionQuery.count() === 0) sectionQuery = mdq(result.text).query(`section3(~"${escaped}")`);
      if (sectionQuery.count() === 0) return;
      result.text = sectionQuery.query('blockquote[0]').setKeyValue('Pagination', strategy).toString();
    }
  };
}

export interface PaginationMethods {
  detectPagination(result: ResearchResult): Promise<void>;
  describePageList(): Promise<string>;
}
