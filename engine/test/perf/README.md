# Timing checks (on demand)

These measure frame times, tap latency, year-switch cost and load metrics in headless Chrome as a throttled phone. Timings taken while the machine is busy don't count, so run them only on an otherwise idle machine, and never as part of a normal build or test run. Each takes the URL of a served page, for example `node engine/test/perf/tap-check.mjs http://127.0.0.1:8766/`.
