<routes>
- Routes holds addresses and nothing else: one bare path per item, starting with /, a dynamic segment written as *.
- Find how this repository declares its routes — a file-system convention or a route table — by reading it. Report a route only when a declaration supports it.
- Trace each changed file upward to what the user reaches: follow its importers, renderers and callers until a route entry is found.
- A change that handles a submission belongs to the page that hosts the control triggering it, not to the handler's own address.
- A server endpoint is traced to its callers in the UI code. When they are not in the repository, look for the capability in /spec.
- Apply the mount points and prefixes the route declarations show.
- One page is one route.
- Address parameters are listed under their route, one sub-item each, starting with ?: the parameter, the value it takes when the value is fixed, whether it is required, and what it is.
- List only the parameters the changed behaviour depends on.
- A sub-item is always an address parameter. A menu, button or link that leads to the behaviour is a step.
</routes>
