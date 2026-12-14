# What was fixed

1. frontend/.env.local was saved as UTF-16 (PowerShell `>`), so Next ignored it and every
   request went to http://127.0.0.1:8000 -> dashboard spun forever. Rewritten as plain UTF-8.
2. The API URL no longer depends on that file: on a *-3000.<region>.devtunnels.ms page the
   frontend automatically calls the matching *-8000 host (src/lib/api.ts). Also 30s timeout
   + clear error message instead of an endless spinner.
3. All 10 files that hardcoded 127.0.0.1:8000 now use the same resolver.
4. Next pinned to 15.5.29 (the package.json had been bumped to 16, which needs the blocked native binary).
5. TypeScript: 43 type errors fixed, deleted unused broken StepJourney.tsx -> `next build` passes.
6. Django (DEBUG only): any *.devtunnels.ms host/origin is accepted for hosts, CORS and CSRF,
   tunnel anti-phishing header allowed, https forwarded scheme trusted (media URLs come back as https).
7. Two harmless pending migrations generated (accounts.0002, projects.0009).

# Run (Windows)

1. run-backend.bat            -> Django on :8000
2. run-frontend-prod.bat      -> prebuilt app on :3000 (no compiler needed)   [recommended]
   or run-frontend-dev.bat    -> hot reload via Babel
3. run-tunnel.bat             -> public tunnel for 3000 and 8000

Open https://dsqdfs4j-3000.inc1.devtunnels.ms/login
Django admin: https://dsqdfs4j-8000.inc1.devtunnels.ms/admin/
