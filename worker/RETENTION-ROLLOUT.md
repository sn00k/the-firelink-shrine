# Byte-budget retention rollout

When the SQLite retention binding is configured and the Worker is in
`active` mode, the budget is 850,000,000 bytes for the gallery's image blobs.
This is not a limit on the Cloudflare account's total storage. A validated
new upload can evict the oldest unpinned gallery copies only if it would
exceed the budget. Pins and Discord originals are protected. The legacy
storage path keeps its separate image-count guard.

Use this checklist for a migration from legacy storage, not for routine
redeploys of an already active catalog.

## Required production wiring

- Bind a single SQLite-backed Durable Object for this guild. Route every
  gallery publish, explicit remove, and pin update through it. Keep the
  existing authorization and Discord operations in the front Worker. Use
  SQLite tables (not one big value) for catalog entries, pins and eviction
  tombstones; make pending reservation/state changes transactional.
- For migration, deploy a pause on legacy mutations while retaining read-only
  gallery and media. Drain in-flight writes, wait for normal KV propagation,
  reconcile a complete listing (including all existing pins) from verified
  source data and then seed the authoritative SQLite catalog without deleting
  anything. Size unknown for old records reserves 2 MB; false/malformed pin
  state aborts migration, not an empty pin list. Independently validate the
  inventory and keep a rollback record before arming.
- The coordinator should put a validated blob before erasing victims and
  commit a persistent reservation and eviction tombstones first. On an
  uncertain put/delete, keep reservations and pause mutations; resume by
  reconciling the exact pending transaction, not by starting a new eviction.
  Feed read status from the committed catalog; the direct block-storage read
  may still briefly return not found as KV replicates.
- Expose authenticated GET /api/embers?before=CANONICAL_ID. Return up to 24
  regular records plus all pins on the first page. Continuation filters pins,
  returning nextCursor as last displayed regular ID where another page
  exists, or null. Sign public media/cursor references at the site; keep old
  unsigned references limited to existing first-page/pinned policy.
- Remove gallery writes from the old Worker before binding the new authority.
  Don't roll back to an older writer after the first durable catalog update.
  The rollback thereafter is mode `review` (durable read-only), until catalog recovery.

Cloudflare SQLite class operations require a class lifecycle deployment.
Wrangler's `new_sqlite_classes` migration or declarative `exports` supports
this; adding a binding alone to the legacy Worker does not provision its class.

## Stage checklist (do not skip)

1. Preserve all old Worker settings, redacted secrets, live build and the exact
   active version; authenticate via the account owner. Do not copy secrets into
   Wrangler JSON. Create an untracked account-specific config with the local
   example's class, binding and migration entries, the real name and existing
   KV namespace, existing Images binding, existing cron and current public
   opt-in settings. Use `keep_vars: true` so CLI does not prune dashboard vars.
   Current dashboard editor wrapper values need to be expressed as regular
   non-secret variables before switching to the TypeScript entry. Keep the
   existing bot token encrypted in Cloudflare.
2. Stage mode `pause` first. Signed Discord writes must report read-only,
   reactions/pins must not mutate anything, public legacy gallery and all
   current media must return unchanged. Wait for in-flight work to drain and
   the complete KV inventory and pin record to converge. Record both.
3. Switch to `seed` and let cron initialise a complete catalog. No image
   deletions occur during seed. Cold start can be repeated without re-seeding.
   Set mode `review`: its authenticated catalog and media use SQLite, while all mutations stay paused. Paginate through its complete inventory and verify the seeded IDs, sizes (or conservative legacy reserve), and full pin
   set against Step 2 before setting `active`. If no secure diagnostic can
   verify that comparison, remain in seed/pause.
4. Switch to `active`; only then is the byte limit used on an actual new,
   valid publish. The incoming blob is put before deleting victims; temporary
   overhead is at most 2 MB plus storage overhead. The default 150 MB buffer
   under the account KV limit covers this gallery's staging but is not a
   reservation against unrelated workloads. Do not create live test posts or
   force storage to a near-cap state.
5. On uncertain storage operations the durable pending row freezes mutations.
   Diagnose using a scoped administrative view. Do not clear the pending
   snapshot blindly or restart the old writer. Committed pins remain readable
   while failures are corrected; any deleted unpinned blob might temporarily
   be listed until reconciliation.

Local manifest is deliberately named `wrangler.retention-local.jsonc`. Do
not publish it. Its KV ID is an empty local placeholder.
