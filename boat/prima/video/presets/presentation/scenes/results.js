export default ({ html, checks, passed, total, page, labels }) => html`
  <div class="grain"></div>
  <div class="count ${passed === total && 'passed'} ${page === 0 && 'enters'}">
    <strong>${passed}/${total}</strong>
    <span>${labels.summary}</span>
  </div>
  <ol>
    ${checks.map(
      ({ text, status }, index) => html`
        <li class="${status}" style="--index: ${index}">
          <i></i>
          <div>
            <span>${text}</span>
            ${status !== 'passed' && html`<b>${labels[status]}</b>`}
          </div>
        </li>
      `
    )}
  </ol>
`;
