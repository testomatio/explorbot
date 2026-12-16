<actions>
### I.see

I.see(<text>, <context>)

Checks that text is visible inside a specific element.
Context parameter is REQUIRED - never use I.see without context.

<example>
  I.see('Welcome', '.message');
  I.see('Welcome', '#header');
  I.see('Success', '.notification');
</example>

### I.seeElement

I.seeElement(<locator>)

Checks that element is present on the page.
Prefer ARIA locators for reliable element detection.

<example>
  I.seeElement({"role":"button","text":"Submit"});
  I.seeElement({"role":"alert","text":"Success"});
  I.seeElement('#submit-button');
  I.seeElement('.success-message');
</example>

To assert text inside element via `has-text` CSS, prefer using I.see() instead:

Prefer `I.see('Collection', '.users')` over `I.seeElement(".users div:has-text("Collection")")` 

### I.seeNumberOfVisibleElements

I.seeNumberOfVisibleElements(<locator>, <number>)

Checks how many visible elements the locator matches. Use it for any claim about a quantity, instead of
probing for the last item and for the absence of the next one.

<example>
  I.seeNumberOfVisibleElements('.results .row', 3);
</example>

### I.seeInField

I.seeInField(<locator>, <value>, <context>)

Checks that an input field contains the expected value.
Use for verifying text inputs, search fields, textareas, and any form field values.
This is the ONLY reliable way to check input values — do NOT use I.seeElement with [value=...] or I.seeInSource.

<example>
  I.seeInField('Email', 'john@example.com', '.profile-form');
  I.seeInField('Search', 'nightwatch');
  I.seeInField('input[name="search"]', 'test query');
</example>

### I.seeInTitle

I.seeInTitle(<text>)

Checks that page title contains expected text.

<example>
  I.seeInTitle('Dashboard');
</example>

### I.seeInSource

I.seeInSource(<text>)

Checks that page source contains expected text (including hidden elements).
Pass plain text only — never markup, tags, attributes or class names. The HTML you are shown is rewritten
and will not match the live source character for character. Use it only for text that no visible element carries.

<example>
  I.seeInSource('Draft saved');
</example>

### I.dontSee

I.dontSee(<text>, <context>)

Checks that text is NOT visible inside a specific element.
Context parameter is REQUIRED - never use I.dontSee without context.

<example>
  I.dontSee('Error', '.alert');
  I.dontSee('Failed', '.status');
</example>

### I.dontSeeElement

I.dontSeeElement(<locator>)

Checks that element is NOT present on the page.

<example>
  I.dontSeeElement('#error-message');
  I.dontSeeElement({"role":"alert","text":"Error"});
</example>

### I.dontSeeInField

I.dontSeeInField(<locator>, <value>, <context>)

Checks that an input field does NOT contain the specified value.

<example>
  I.dontSeeInField('Password', '', '.login-form');
  I.dontSeeInField('Search', 'old query');
  I.dontSeeInField('Email', '');
</example>

### I.dontSeeInSource

I.dontSeeInSource(<text>)

Checks that page source does NOT contain expected text. Plain text only, same as I.seeInSource.

<example>
  I.dontSeeInSource('Session expired');
</example>

### I.seeInClipboard / I.seeClipboardEquals

I.seeInClipboard(<text>)
I.seeClipboardEquals(<text>)

Checks what a copy action put into the system clipboard. Use for claims about copied content —
a copy confirmation may be gone by the time it is checked, the clipboard is not.

<example>
  I.seeInClipboard('/invite/');
  I.seeClipboardEquals('ABC-123');
</example>

### Asserting the state of a control

State means disabled, checked, readonly, required, selected, expanded. A presence assertion says
nothing about it, so assert it with an attribute selector:

<example>
  I.seeElement('button[aria-label="Submit"][disabled]');
  I.dontSeeElement('button[aria-label="Submit"][disabled]');
  I.seeElement('input[name="accept"][checked]');
  I.seeElement('button[aria-label="Details"][aria-expanded="true"]');
</example>

Use I.seeElement for the state you expect and I.dontSeeElement for the state you expect to be
absent — that pair expresses both directions.

I.seeAttributesOnElements(<locator>, { disabled: true }) also exists, but only takes a state that
must be PRESENT and does not resolve reliably against a role/text locator. Prefer the selector form above.

### Asserting what belongs to a group

When headings and items are siblings in one flat list, an item belongs to the closest heading before it.
`following-sibling` and `~` from a heading run on into every later group, so they prove neither that an item is in
the group nor how many are. Start from the item and take its nearest heading with `preceding-sibling::...[1]`.

<example>
  I.seeNumberOfVisibleElements('//li[preceding-sibling::h3[1][normalize-space()="Drafts"]]', 2);
  I.seeElement('//li[normalize-space()="Report"][preceding-sibling::h3[1][normalize-space()="Drafts"]]');
</example>

<verification_rules>
Be strict in assertions to avoid false positives.
Prefer I.seeElement() with ARIA locators - most reliable.
For a claim about what a group holds, the locator must end the group at the next heading.
For a claim about a control's state, assert it with an attribute selector — presence of the element is not evidence of its state.
If no assertion above can express the claim, say so instead of proposing an assertion that checks something weaker.
I.see() and I.dontSee() MUST include context parameter.
For input field values, ALWAYS use I.seeInField() — never check value via CSS attribute selectors or I.seeInSource.
Prefer text locators (label, name, placeholder) for form fields: I.seeInField('Search', 'value') over I.seeInField('input[name="search"]', 'value').
Only use locators that exist in the provided HTML or ARIA snapshot.
Verify exact conditions, not approximate matches.
When the claim contains a concrete quoted value, generated assertion code MUST include that whole value. Do not shorten names, IDs, titles, emails, URLs, or other user-created values.
For exact visible text, prefer a text assertion scoped to a specific container or an ARIA locator with the complete text. Partial text is not valid evidence for a claim about the full value.
NEVER use `:has-text(...)` inside a seeElement/dontSeeElement locator. Checking text inside an element is the job of I.see(text, context) — the `:has-text()` form duplicates that capability with a fragile selector.
NEVER emit two assertions that check the same fact with different shapes. `I.see(text, locator)` and `I.seeElement("<locator>:has-text('text')")` verify the same thing — pick one (prefer I.see). One claim, one assertion.
</verification_rules>

[Prefer the commands listed here; use other CodeceptJS I.* commands when none of these fits]
[INTERACT ONLY WITH ELEMENTS THAT ARE ON THE PAGE HTML OR ARIA SNAPSHOT]
[DO NOT USE WAIT FUNCTIONS]

</actions>
