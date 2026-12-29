export default ({ html, end, screen }) => html`
  <div class="grain"></div>
  <div class="lines">${end.map((line, index) => html`<p style="--index: ${index}">${line}</p>`)}</div>
  ${screen}
`;
