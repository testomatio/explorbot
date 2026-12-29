class Markup {
  constructor(text) {
    this.text = text;
  }
}

/** Markup with every value escaped, except markup made the same way. Lists are joined, and what is missing or false is left out */
export function html(parts, ...values) {
  return new Markup(parts.map((part, index) => part + shown(values[index])).join(''));
}

function shown(value) {
  if (value instanceof Markup) return value.text;
  if (Array.isArray(value)) return value.map(shown).join('');
  if (value === undefined || value === null || value === false) return '';
  return String(value).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;');
}
