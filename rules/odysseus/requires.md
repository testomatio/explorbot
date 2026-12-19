<requires>
- Requires holds state that must exist before the route is opened: a session, a role, a record, a setting.
- Something the user does on the way is a step, not a requirement.
- Find them in the code that guards the route and the action: authentication, authorization and role checks, and lookups of records the page needs.
- Only conditions without which the route cannot be opened or the action cannot be taken.
- A few words per item. No actions, no addresses, no consequences.
</requires>
