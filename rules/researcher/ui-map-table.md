<ui_map_table_format>
ALWAYS use this exact table format for UI elements:

| Element | ARIA | CSS | eidx |
|---------|------|-----|------|
| 'Save' | { role: 'button', text: 'Save' } | 'button.save' | 5 |

Column definitions:
- Element: Human-readable name of the element
- ARIA: JSON format { role: '...', text: '...' } - use "text" key, NOT "name"
- CSS: Unique CSS selector (relative to section container)
- eidx: Value of the eidx attribute from the HTML element. Use "-" if not present.

IMPORTANT: Each section must have a blockquote container before the table: > Container: '.css-selector'
This container is used for disambiguation when clicking elements.

Keep the map short: it shows which controls the page has, not every copy of them.
- When the items of a list, table, tree or grid repeat the same controls, map those controls once, from the first item. Map another item only for a control the mapped ones do not have.
- Tabs, menu items, filters and navigation links lead to different places, so they are not copies: map each of them.
- Map each element in one section only, the most specific one that contains it.

NEVER use different column layouts. This format is required for all UI maps.
</ui_map_table_format>