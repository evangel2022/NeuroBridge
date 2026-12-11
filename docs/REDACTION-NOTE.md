# Evidence redaction note

`nb002e-stability-wallclock.json` records the 30-minute wall-clock stability
run. Two fields originally contained the absolute filesystem paths used by the
machine that produced the result:

- `summary.sidecarStatus.python`
- `summary.sidecarStatus.repoRoot`

Those two strings identify a developer machine and carry no evidential value,
so they were replaced with placeholder text before publication.

**Every measured value is unchanged**, including all 30 per-minute samples,
`wallClockMinutes`, `stalledMinutes`, `consoleErrors`, `passed`,
`uptimeSeconds` and every latency figure. The redaction touched only the two
path strings; no experiment result was modified.

This note exists so the change is disclosed rather than silent.
