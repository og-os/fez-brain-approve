# vendor/supabase-js-2.120.1.js

One self-contained ES module of `@supabase/supabase-js@2.120.1` (and its dependencies: auth-js,
functions-js, postgrest-js, realtime-js, storage-js 2.120.1; @supabase/phoenix 0.4.5; iceberg-js 0.8.1;
tslib 2.8.1). It has no network imports: the page loads it from its own site, so the page's
Content-Security-Policy can allow scripts from `'self'` only.

sha256: 9a71d9f846106b776b925ee5fe5d1c4f9f5f0a2b8a5fd13dcaf85752788067c2

## How it was built

    bash scripts/build-approve-vendor.sh          # writes this file and prints its sha256
    bash scripts/build-approve-vendor.sh --check  # rebuilds to a temp file and compares, byte for byte

- Bundler: `deno bundle` (Deno 2.9.9, esbuild 0.25.5), `--platform browser --format esm`, not minified,
  so it can be read and reviewed.
- Inputs, committed under `scripts/approve-vendor/`: `entry.js` (`export * from "npm:@supabase/supabase-js@2.120.1"`),
  `deno.json` and `deno.lock`. The lock pins every npm tarball by its registry integrity hash, and the build runs
  with `--frozen-lockfile`, so a different package cannot slip in.
- The only change after bundling: esbuild's source-path comments, which name the builder's local npm cache,
  are rewritten to `// npm:<package>/<version>/<file>`.

`tests/approve_site_test.ts` checks that this file's sha256 is the one above and that it has no `http(s)` imports.
After any rebuild, put the new sha256 here.
