# The Firelink Shrine

A guild site for World of Warcraft: Forever. [firelink.robins.nu](https://firelink.robins.nu/) is public and does not require a Discord or ChatGPT account.

- **The Bonfire** shows the next three scheduled Discord events marked `Web:`.
- **Embers** shows screenshots and guild moments approved in Discord by an Ember Keeper.
- **Armory** links to the guild's Blizzard roster.

The site uses Nuxt, Vue and TypeScript. Firelink Keeper and the Sites proxy are also written in TypeScript. The build emits JavaScript modules for deployment.

## Run locally

Use Node.js 22.18 or later.

```sh
npm ci
npm run dev
npm test
npm run typecheck
```

Local development shows sample content by default and does not require Discord, Cloudflare or ChatGPT Sites credentials. Run `npm run generate` to export the frontend to `.output/public`.

## Post a screenshot

1. Post one PNG, JPEG or WebP (up to 20 MB with automatic optimisation enabled) in `#embers`. **Optimise an Image** is optional: if Discord or the bot rejects a large file, the tool can shrink a local original up to 40 MB and 24 megapixels without uploading it.
2. If you want a caption, add a separate `Caption:` line in the same post. Captions support plain text, `*italics*` and `**bold**`.
3. An Ember Keeper can add 🔥 to publish a gallery copy (at most 2 MB; the original stays in Discord), 📌 to pin a published image, or use **Apps → Firelink Keeper → Remove from Embers** to remove it from the site without deleting the Discord post.

Only post images and captions that can be shared publicly. The Discord post and the copy in the gallery are separate.

## Deploy

The live site is hosted on **ChatGPT Sites**. The bot runs separately on **Cloudflare Workers Free** with **Workers KV**. The site reads the public gallery and event data through a server-to-server proxy; direct access to the bot's gallery endpoints stays private.

1. For the bot, start with `wrangler.test.example.jsonc` and follow the [Worker setup guide](worker/README.md). Run `npm run build:bot` to produce the bundled Worker at `dist-bot/index.js`.
2. For the site, copy `.openai/hosting.example.json` to `.openai/hosting.json` and set your project ID. Set the Worker origin in `worker/sites-preview.ts` if you are deploying a separate instance.
3. Build the production site:

   ```sh
   NUXT_PUBLIC_USE_LIVE_API=true npm run generate
   npm run build:sites
   ```

4. Configure `EMBERS_PREVIEW_KEY` as a Sites runtime secret. When publishing to everyone, set `FIRELINK_PUBLIC_READ=true` and select **Public** in Sites sharing. The flag enables anonymous reads in the app; Sites sharing still controls who can reach the site.
5. Optionally run `npm run smoke:builds` after both builds to check the packaged site and bot without contacting Discord. Publish through Sites and test the home page, the gallery and Bonfire while signed out. A push to GitHub does not deploy either the site or the bot.

Keep Discord tokens, Sites secrets, project-specific configuration, generated builds and gallery uploads out of Git.

## License

Released under the [MIT License](LICENSE).
