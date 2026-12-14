import { test } from 'node:test'
import assert from 'node:assert/strict'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import EmberCaption from '../app/components/EmberCaption.ts'
import { plainEmberCaption } from '../app/utils/ember-caption.ts'

const render = (caption) => renderToString(h(EmberCaption, { caption }))
test('renders whole Namikaze caption in italics without visible markers', async () => {
  const joke = 'Namikaze thinks gnomes taste better than conjured bread.'
  assert.equal(await render('*' + joke + '*'), '<span class="ember-caption"><em>' + joke + '</em></span>')
  assert.equal(plainEmberCaption('*' + joke + '*'), joke)
})
test('allows plain, bold, and italic text in a single caption', async () => {
  assert.equal(await render('A **bold** mage with *x* frost'), '<span class="ember-caption">A <strong>bold</strong> mage with <em>x</em> frost</span>')
  assert.equal(await render('A 2 * 4 roll and **unfinished'), '<span class="ember-caption">A 2 * 4 roll and **unfinished</span>')
})
test('HTML and links are inert even inside formatted segments', async () => {
  assert.equal(await render('**<img src=x onerror=alert(1)>** [x](https://example.test)'), '<span class="ember-caption"><strong>&lt;img src=x onerror=alert(1)&gt;</strong> [x](https://example.test)</span>')
})
