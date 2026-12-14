import { defineComponent, h } from 'vue'
import { parseEmberCaption } from '../utils/ember-caption.ts'

export default defineComponent({
  name: 'EmberCaption',
  props: { caption: { type: String, required: true } },
  setup(props) {
    return () => h('span', { class: 'ember-caption' },
      parseEmberCaption(props.caption).map(({ tag, text }) => tag ? h(tag, text) : text))
  },
})
