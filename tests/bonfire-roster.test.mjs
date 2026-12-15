import test from 'node:test'
import assert from 'node:assert/strict'
import { raidClassColor, raidIconSrc, raidRoleNames } from '../app/utils/bonfire-roster.ts'

test('raid roster uses only one fixed no-user-content emoji origin', () => {
  assert.equal(raidIconSrc('123456789012345678'), 'https://cdn.discordapp.com/emojis/123456789012345678.webp?size=48')
  for (const id of ['', 'https://example.com/image', '../123456789012345678', 123456789012345670, '123456789012345678\n']) assert.equal(raidIconSrc(id), undefined)
})
test('roster classes and roles retain deterministic colors, order and safe fallbacks', () => {
  assert.equal(raidClassColor('Mage'), '#3fc7eb')
  assert.equal(raidClassColor('__proto__'), 'currentColor')
  assert.deepEqual(raidRoleNames, ['Tanks','Healers','Melee','Ranged'])
})

test('raid roster renders visible labels, read-safe emoji links and a real zero total', async () => {
  const { readFile, mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { fileURLToPath, pathToFileURL } = await import('node:url')
  const { compileScript, parse } = await import('@vue/compiler-sfc')
  const { renderToString } = await import('vue/server-renderer')
  const { createSSRApp } = await import('vue')
  const source = await readFile(new URL('../app/components/BonfireRoster.vue', import.meta.url), 'utf8')
  const scratch = await mkdtemp(fileURLToPath(new URL('./.test-bonfire-', import.meta.url)))
  try {
    const { descriptor } = parse(source)
    const built = compileScript(descriptor, { id: 'raid-case', inlineTemplate: true, templateOptions: { ssr: true } })
    const code = built.content.replace('../utils/bonfire-roster.ts', new URL('../app/utils/bonfire-roster.ts', import.meta.url).href)
    const out = scratch + '/Roster.mts'
    await writeFile(out, code)
    const { default: Roster } = await import(pathToFileURL(out).href)
    const html = await renderToString(createSSRApp(Roster, {
      roles: [{name:'Ranged',count:3},{name:'Tanks', count:0},{name:'Healers', count:0},{name:'Melee', count:0}],
      classes: [{name:'Mage',count:3,iconId:'123456789012345678',specs:[{name:'Arcane',count:2},{name:'Frost',count:1,iconId:'https://example.com/image'}]}],
    }))
    assert.match(html, /3 confirmed/)
    assert.match(html, /Tanks.*Healers.*Melee.*Ranged/)
    assert.match(html, /Mage \(3\)/)
    assert.match(html, /Arcane ×2.*Frost ×1/)
    assert.match(html, /cdn\.discordapp\.com\/emojis\/123456789012345678\.webp\?size=48.*referrerpolicy="no-referrer"/)
    assert.doesNotMatch(html, /example\.com/)
    const zero = await renderToString(createSSRApp(Roster, { confirmedCount:0, classes:[], statuses:[{name:'Tentative',count:3},{name:'Absence',count:5},{name:'Late',count:1},{name:'Bench',count:0}] }))
    assert.match(zero, /0 confirmed/)
    assert.match(zero, /Late <b[^>]*>1<\/b>.*Tentative <b[^>]*>3<\/b>/)
    assert.doesNotMatch(zero, /Bench|Absence/)
  } finally { await rm(scratch, { recursive:true, force:true }) }
})
