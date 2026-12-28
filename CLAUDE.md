# presage-hack: project rules

DEV.to Presage SmartSpectra SDK Challenge, Round Two. Solo entry. Internal notes (checklist, post draft, handoff) live in `private/`, which is gitignored.

## Ownership and privacy
- Personal project: no code, tools, accounts, keys, branding or data from any employer.
- Git remote is a **personal, private** GitHub repo. It stays private until the
  submission is due. Make it public only when the user says so, right before publishing the DEV post (the rules
  require a public repo).
- Never commit the SmartSpectra API key. It goes in `.env`, which is gitignored; `.env.example` holds placeholders.

## Contest rules made into code rules
- No diagnosis, treatment or medical claims, anywhere (UI, README, post, video). Say "signal" or "reading", not
  "health" or "stress level" as fact. Breaking this disqualifies the entry.
- Camera consent comes first: no camera before the user explicitly opts in, a visible "camera on" state and a
  one-click stop.
- Show at least one live Presage signal on screen; the demo video must show the SDK running live.
- Keep video on the device. Document telemetry: what the SDK sends and how to turn it off.
- Never publish the DEV post, post comments or send emails; draft them for the user.
