# The Firelink Shrine

A guild site for World of Warcraft: Forever. [firelink.robins.nu](https://firelink.robins.nu/) is public and does not require a Discord or ChatGPT account. Signing up for raids and posting screenshots happens in the guild's Discord.

- **[The Bonfire](https://firelink.robins.nu/#bonfire)** shows the next three events across Discord's scheduled events and Raid-Helper. The nearest gets a full card, and the next two appear under **Upcoming Events**. Raid cards show confirmed totals, roles, classes and specialisations, plus Bench, Late and Tentative when applicable. Participant names stay in Discord.
- **[Embers](https://firelink.robins.nu/#embers)** is a gallery of screenshots approved by an Ember Keeper. Open a picture for fullscreen, zoom and pan. Close the viewer with Escape or by clicking outside it.
- **[Armory](https://firelink.robins.nu/#armory)** links to the guild's Blizzard roster.

## Events and raid sign-ups

- **Guild event:** Create a regular Discord event with a title starting with `Web:`. Only use this prefix when the event details are suitable for the public site.
- **Raid:** On our server, Flamecallers use Raid-Helper's `/create` and select `#raid-signup`. For WoW: Forever, choose the class-based **WoW: Forever (C)** template. No `Web:` prefix or duplicate Discord event is needed. **Sign up in Discord** opens the original post, where members choose their class and spec.

## Post a screenshot

1. Post a PNG, JPEG or WebP of up to 20 MB in `#embers`, subject to Discord's own upload limit. For a caption, add a separate `Caption:` line in the same post. Captions support plain text, `*italics*` and `**bold**`.
2. An Ember Keeper reacts with 🔥 to publish a gallery copy or uses `/ember` to publish directly. 📌 pins an already published image. **Remove from Embers** in the message's **Apps** menu removes the gallery copy without deleting the Discord post.
3. The bot optimises larger images automatically. The site's **Optimise an Image** tool is optional. It can shrink a local image up to 40 MB and 24 megapixels without uploading it.

Only submit images and captions that can be shared publicly. The gallery copy is separate from the Discord original.

## Development

The frontend uses Nuxt, Vue and TypeScript. The Discord Worker and the Sites proxy are also written in TypeScript.

Use Node.js 22.18 or later:

```sh
npm ci
npm run dev
```

Local development shows sample content and does not need Discord, Cloudflare or ChatGPT Sites credentials. Run `npm test` and `npm run typecheck` to verify changes.

## Deploy

The website runs on **ChatGPT Sites**. The Discord app runs separately on **Cloudflare Workers**. A push to GitHub does not deploy either service.

1. For the Discord Worker, start with `wrangler.test.example.jsonc` and follow the [Worker setup guide](worker/README.md). `npm run build:bot` produces `dist-bot/index.js`. The current gallery uses Workers KV, Cloudflare Images and a SQLite-backed Durable Object for retention.
2. For the site, copy `.openai/hosting.example.json` to `.openai/hosting.json` and set your project ID. If this is a separate instance, set its Worker origin in `worker/sites-preview.ts`.
3. Generate the frontend and package the Sites proxy:

   ```sh
   NUXT_PUBLIC_USE_LIVE_API=true npm run generate
   npm run build:sites
   ```

   The frontend is generated in `.output/public`. After building both services, run `npm run smoke:builds` to check the packaged site and bot without contacting Discord.
4. Set `EMBERS_PREVIEW_KEY` as a Sites runtime secret. For a public site, set `FIRELINK_PUBLIC_READ=true` and select **Public** in Sites sharing. The flag enables anonymous reads in the app; Sites sharing still controls who can open the site. Direct reads from the Discord Worker remain private.
5. Publish through Sites and check the home page, gallery and Bonfire while signed out.

Keep tokens, secrets, deployment-specific configuration, generated builds and gallery uploads out of Git.

## License

Released under the [MIT License](LICENSE).
