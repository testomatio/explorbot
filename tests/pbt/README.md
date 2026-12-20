# Property-based tests

Run `bun run test:pbt` from the repository root. Each fast-check property runs up to 100 generated cases by default. The regular `bun run test:unit` command only selects `tests/unit`.

For a longer, repeatable run use `PBT_RUNS=1000 PBT_SEED=731 bun run test:pbt`. To replay a failure, use the seed printed by fast-check and the same run count. You can limit replay to one file with `PBT_RUNS=1000 PBT_SEED=731 bun test tests/pbt/state.test.ts --timeout 60000`. Fast-check shrinks a failure to a smaller input and prints the counterexample.

Shared generators and run settings live in `generators.ts`. The tests use synthetic observations, layout probes and WebSocket frames. Tracker and plan tests write to temporary directories. No model, browser or server is required.
