const LONG_TITLE = 45; // letters: a longer title takes three lines at full size and meets the screen below it

export default ({ html, title, subtitle, screen }) => html`
  <div class="grain"></div>
  <div class="words ${title.length > LONG_TITLE && 'long'}">
    <h1>${title}</h1>
    ${subtitle && html`<p>${subtitle}</p>`}
  </div>
  ${screen}
`;
