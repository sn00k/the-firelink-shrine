export default defineNuxtConfig({
  devtools: { enabled: false },
  telemetry: false,
  compatibilityDate: '2026-12-12',
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'The Firelink Shrine | WoW Forever',
      meta: [{ name: 'description', content: 'A place by the fire for our World of Warcraft: Forever guild.' }],
      link: [{ rel: 'icon', href: '/art/crest.svg', type: 'image/svg+xml' }],
    },
  },
  runtimeConfig: {
    public: {
      useLiveApi: false,
      armoryUrl: 'https://worldofwarcraft.blizzard.com/en-gb/forever/eu/armory/guild/the-firelink-shrine',
    },
  },
})
