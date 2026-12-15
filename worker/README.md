# Firelink Keeper

Firelink Keeper connects the guild's Discord server to Embers and The Bonfire. The bot runs in `worker/index.ts` on Cloudflare Workers Free with Workers KV. The Worker and its Sites proxy are both TypeScript. The public website runs separately on ChatGPT Sites and reads from the bot through `worker/sites-preview.ts`.

## Configure the Worker

Use `wrangler.test.example.jsonc` as a starting point for the current KV setup. Wrangler can deploy `worker/index.ts` directly. For a build without deployment, run `npm run build:bot` from the repository root; the JavaScript module is `dist-bot/index.js`.

| Setting | Purpose |
| --- | --- |
| `EMBERS_KV` | Bind the Workers KV namespace that holds published images and captions. |
| `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY` | Identify the Discord application and verify interaction signatures. |
| `DISCORD_BOT_TOKEN` | Store the bot token as a Worker secret. Never put it in Git or frontend code. |
| `DISCORD_GUILD_ID` | Limit the bot to the intended Discord server. |
| `DISCORD_CHANNEL_ID`, `DISCORD_EMBERS_CHANNEL_ID` | Restrict commands to the configured channels. Scheduled reaction checks only read the Embers channel. |
| `DISCORD_ALLOWED_ROLE_IDS` | Set the Ember Keeper role ID. Server administrators need this role too. |
| `TEST_ONLY` | Keep this set to `true` for the live KV setup. Despite its name, it keeps the bot's data routes private; it does not turn off automation or change who can use the bot. |
| `PREVIEW_READ_KEY_SHA256` | SHA-256 digest of the server-to-server read key. Store the original 43-character base64url key as the Sites secret `EMBERS_PREVIEW_KEY`. |
| `EMBERS_REACTIONS_NOT_BEFORE` | Start of the reaction scan window, as Unix time in milliseconds. Use a cutoff from before the first post you intend to process. |
| `EMBERS_REACTIONS_ENABLED` | Enable scheduled reaction processing after checking the channel and role settings. |
| `EMBERS_PINNING_ENABLED` | Allow Ember Keepers to pin and unpin published images with 📌. |
| `EMBERS_CONFIRM_PUBLICATION` | Reply in the channel once the image is saved, without pinging the author. |
| `EMBERS_RESET_REACTIONS` | Allow **Remove from Embers** to clear 🔥 on the selected post so a new approval can publish it again. |
| `BONFIRE_PREVIEW_ENABLED` | Allow Sites to read opted-in Discord events through the private proxy. |

Keep Discord IDs as strings. Direct unauthenticated requests to the Worker gallery, media and event routes must stay blocked, even when the site is public.

## Connect Discord

1. Install the Discord app in the intended server with the bot and application command scopes. Don't grant **Administrator**. Give the bot access only to the channels it needs. In `#embers`, it needs **View Channel** and **Read Message History** to scan posts, **Send Messages** for confirmation replies, and **Manage Messages** only if it should clear 🔥 reactions. The reaction flow also relies on the app's **Message Content Intent** to read attachments and captions.
2. Set the app's **Interactions Endpoint URL** to the Worker URL followed by `/api/discord`. Discord verifies this endpoint with a signed ping.
3. Register `commands.json` as guild commands. Send each command object separately to Discord's `POST /api/v10/applications/{application_id}/guilds/{guild_id}/commands` endpoint with bot authentication. Allow the Ember Keeper role to use the message command in Discord's app settings if it isn't visible. The Worker independently checks the server, channel and role.
4. Add the Cron Trigger `*/2 * * * *` to check `#embers` every two minutes. Verify with a harmless test image and check that an account without Ember Keeper cannot publish, pin or remove it. Keep the bot on Workers Free and review the [Workers KV limits](https://developers.cloudflare.com/kv/platform/pricing/) before changing traffic or storage settings.

## How Embers works

- A Keeper's 🔥 copies the first eligible attachment from an ordinary Discord post. The scan considers the most recent 25 posts in `#embers`, no older than seven days. The Worker checks the attachment is from Discord and accepts only PNG, JPEG or WebP, up to 20 MB with the Images binding or 1 MB without it. An authorised flame on a post with only oversized images gets one reply pointing to the site optimiser.
- A separate `Caption:` line becomes the gallery caption, up to 140 characters. Other chat text and the attachment's alt text are not copied. Use the site optimiser to reduce file size and avoid publishing unwanted original image metadata.
- 📌 pins an image already published via 🔥. Removing the last approved 📌 returns the image to Latest Embers, without deleting it. The site shows up to six pins and reveals the latest images six at a time.
- Use `/ember-remove` with the ID from the bot, or **Remove from Embers** on the original Discord message. Removing the post or its 🔥 reaction alone does not delete the website copy. If clearing 🔥 is enabled, the message command clears only that emoji on the selected post. If clearing fails, the Worker keeps the image removed and blocks automatic re-publication from the existing reactions.
- KV stores the published copy and its caption, not an additional copy of the original. The app limits the gallery to 200 images. The separate R2 and Cloudflare Images paths in the code are optional and are not enabled in the current deployment.

## How The Bonfire works

Create an event under Discord's **Events** and prefix the title with `Web:` to show it on the site. Only the next three upcoming scheduled events appear. The main card shows the description and optional end time; the two compact rows show the start time and location when available. Times use the Stockholm time zone.

Use `Web:` only when the title, description and venue are suitable for the public. The site doesn't copy attendee lists or private channel links. Public voice events use a generic voice indicator; the site links to the Discord event itself, not a server invite.

## Test

```sh
npm test
npm run typecheck
```

The tests cover signed Discord commands, role checks, image limits, pinning and removal, event filtering and the public read-only proxy. After a live deployment, test an approved 🔥, 📌 and removal in Discord, and verify that the site loads without sign-in while direct bot data routes remain private.

### Automatic image optimisation

Bind Cloudflare Images to the Worker as `IMAGES` to accept PNG, JPEG or WebP originals up to 20 MB from Discord. Files at or below 1 MB are kept as-is. Larger files are encoded as WebP, at most 2048 px on the longest edge and at most 2 MB. Original attachments remain in Discord. Without the binding, the existing 1 MB direct-upload limit applies. The guild site’s **Optimise an Image** tool is the manual fallback.

### Gallery retention

When the SQLite retention binding is active, Embers uses an 850 MB budget for
its gallery copies instead of an image-count limit. A new copy can evict the
oldest unpinned gallery copies only if it would otherwise exceed that budget.
Pictures already pinned in Embers are protected. Discord posts, attachments
and reactions are not deleted by automatic retention.

The [retention rollout](RETENTION-ROLLOUT.md) explains the paused migration,
review mode and recovery. Without the active binding, the legacy storage
keeps its existing 200-image guard.

## Raid sign-ups on The Bonfire

Optional `RAID_SIGNUP_CHANNEL_ID` enables Raid-Helper discovery in one approved guild text
channel. Keep it unset until the guild has selected a channel whose raid titles and
aggregate signup counts may be shown on the public site. Firelink Keeper needs
View Channel and Read Message History on that channel. It makes no Discord or
Raid-Helper writes and does not require a separate Raid-Helper API key.

Discovery reads the newest 30 channel messages and requests at most 20 matching
Raid-Helper events. It uses only messages authored by the official Raid-Helper bot
and verifies the event's guild, channel, and message IDs before publication. Keep
the channel dedicated to raid signup posts. The public response exposes aggregate class, specialization, role, and
Bench, Late, and Tentative counts plus the Discord signup link, not raw signups, names, member IDs, or the
Raid-Helper description. Existing Discord scheduled events still opt in with
`Web:` and share the same chronological three-card limit.
