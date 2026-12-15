# Firelink Discord Worker

The Discord app (originally called Firelink Keeper) connects the guild server to Embers and The Bonfire. It runs on Cloudflare Workers. The public website runs separately on ChatGPT Sites and reads from the bot through the TypeScript [Sites proxy](sites-preview.ts).

## Configure the Worker

Use [the KV example](../wrangler.test.example.jsonc) as a starting point for an untracked deployment configuration. It does not configure every live binding. Wrangler can deploy `worker/index.ts` directly. For a local bundle, run `npm run build:bot` from the repository root; the output is `dist-bot/index.js`.

| Setting | Purpose |
| --- | --- |
| `EMBERS_KV` | Bind the Workers KV namespace for image copies, captions and reaction state. |
| `IMAGES` | Bind Cloudflare Images to optimise Discord attachments over 1 MB. |
| `EMBERS_RETENTION`, `EMBERS_RETENTION_MODE` | Use the SQLite-backed Durable Object and `active` mode for the byte budget after following the [retention rollout](RETENTION-ROLLOUT.md). |
| `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY` | Identify the Discord application and verify interaction signatures. |
| `DISCORD_BOT_TOKEN` | Store the bot token as a Worker secret. Never put it in Git or frontend code. |
| `DISCORD_GUILD_ID` | Restrict the integration to the intended Discord server. |
| `DISCORD_CHANNEL_ID`, `DISCORD_EMBERS_CHANNEL_ID` | Limit commands to the configured channels. Scheduled reactions and the message removal command use the Embers channel. |
| `DISCORD_ALLOWED_ROLE_IDS` | Set the Ember Keeper role ID. Server administrators need this role too. |
| `TEST_ONLY` | Keep this set to `true` for the KV-backed deployment. It gates direct access to data routes without disabling automation. |
| `PREVIEW_READ_KEY_SHA256` | Store the SHA-256 digest of the server-to-server read key. Store the original 43-character base64url key as the Sites secret `EMBERS_PREVIEW_KEY`. |
| `EMBERS_REACTIONS_NOT_BEFORE` | Start of the reaction scan window, as Unix time in milliseconds. Use a cutoff from before the first post you intend to process. |
| `EMBERS_REACTIONS_ENABLED` | Enable scheduled reaction processing after checking the channel and role settings. |
| `EMBERS_PINNING_ENABLED` | Allow Ember Keepers to pin and unpin published images with 📌. |
| `EMBERS_CONFIRM_PUBLICATION` | Reply in the channel once the image is saved, without pinging the author. |
| `EMBERS_RESET_REACTIONS` | Allow **Remove from Embers** to clear 🔥 on the selected post so a new approval can publish it again. |
| `BONFIRE_PREVIEW_ENABLED` | Enable the authenticated Bonfire read route for both event sources. |
| `RAID_SIGNUP_CHANNEL_ID` | Optional. Enable Raid-Helper discovery in one approved guild text channel. |

Keep Discord IDs as strings. Check that unauthenticated callers cannot read the Worker gallery, media or event routes, even when the site is public.

## Connect Discord

1. Install the Discord app in the intended server with the bot and application command scopes. Don't grant **Administrator**. In `#embers`, give the bot **View Channel** and **Read Message History** to scan posts, **Send Messages** for confirmation replies and oversized-file notices, and **Manage Messages** only if it should clear 🔥 reactions. Enable **Message Content Intent** so the bot can read attachments and captions.
2. Set the app's **Interactions Endpoint URL** to the Worker URL followed by `/api/discord`. Discord verifies this endpoint with a signed ping.
3. Register [`commands.json`](commands.json) as guild commands. Send each command object separately to Discord's `POST /api/v10/applications/{application_id}/guilds/{guild_id}/commands` endpoint with bot authentication. Allow the Ember Keeper role to use the message command in Discord's app settings if it isn't visible. The Worker independently checks the server, channel and role.
4. Configure the cron trigger `*/2 * * * *` to check Embers every two minutes.

## The Bonfire

Both event sources share a three-event list, sorted by start time and displayed in the Stockholm time zone. The earliest event gets the main card; the next two appear in compact form.

- **Discord scheduled events:** Add `Web:` to the title to opt in. Make sure the title, venue and description are suitable for the public. The site links to the Discord event, not to an invite or a private voice channel. It doesn't copy attendee lists.
- **Raid-Helper:** Set `RAID_SIGNUP_CHANNEL_ID` to the ID of the approved channel (on this server, `#raid-signup`). The Firelink app only needs **View Channel** and **Read Message History** there. Raid-Helper posts the event; keep its posting permissions and the raid leads' create/edit permissions separate. The integration does not need a Raid-Helper API key or Premium, and does not post to Discord. Members still need access to the channel to sign up.

The raid integration scans the latest 30 messages and checks up to 20 candidates authored by the official Raid-Helper bot. It verifies the event against its guild, channel and message IDs. Keep this channel dedicated to signup posts so unrelated messages don't crowd raids out of the scan window.

Raid cards show aggregate counts for confirmed sign-ups, roles, classes and supported specialisations. Bench, Late and Tentative appear only when nonzero and do not count as confirmed. Absence, participant names, member IDs, raw sign-ups and the Raid-Helper description are not published. **Sign up in Discord** links to the original post.

## Embers

- 🔥 from an Ember Keeper copies the first eligible attachment from an ordinary Discord post. The scan considers up to 25 recent posts, no older than seven days and after the configured cutoff. A separate `Caption:` line becomes the gallery caption, up to 140 characters. Other chat text and attachment alt text are not copied.
- Ember Keepers can also use `/ember` to publish directly. Both paths accept PNG, JPEG and WebP. With the Images binding, the limit for Discord originals is 20 MB. Files of up to 1 MB are kept as-is; larger files are converted to WebP, capped at 2048 px on the longest side and 2 MB. Without the binding, the file limit is 1 MB. On reaction-based uploads rejected for size, the bot can reply with a link to the site's manual optimiser.
- 📌 pins a published image. Removing the last approved 📌 makes it a regular gallery item again. The site shows up to six pins and reveals recent images six at a time.
- Use `/ember-remove` with the ID from the bot, or **Remove from Embers** on the original Discord message. Deleting the Discord post or removing 🔥 alone does not delete the gallery copy. When enabled, the message command clears only 🔥 on that message. If the approval cannot be reset, the old reaction does not immediately republish the copy.
- In active retention mode, a new copy that would exceed the 850 MB gallery-image budget can evict the oldest unpinned copies. This does not touch Discord posts, attachments or reactions. The KV-only legacy path retains its 200-image guard. See the [retention rollout](RETENTION-ROLLOUT.md) before changing modes or storage.

## Verify

```sh
npm test
npm run typecheck
```

After a deployment, use a harmless image to verify publishing, pinning and removal with an Ember Keeper, and check that another member cannot perform those actions. Verify a `Web:` event and a Raid-Helper signup (if enabled) on Bonfire. From a signed-out browser, confirm that the site reads work and that direct bot reads remain blocked.
