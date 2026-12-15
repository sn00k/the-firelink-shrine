const classColors: Record<string, string> = {
  warrior:'#c69b6d', paladin:'#f48cba', hunter:'#aad372', rogue:'#fff468', priest:'#fff', shaman:'#6bb6ff',
  mage:'#3fc7eb', warlock:'#a598ff', druid:'#ff7c0a', 'death knight':'#ff747e', monk:'#00ff98',
  'demon hunter':'#d99cf4', evoker:'#71cdc0',
}
export const raidClassColor = (name: string) => Object.hasOwn(classColors, name.toLowerCase()) ? classColors[name.toLowerCase()] : 'currentColor'
export const raidIconSrc = (id: unknown) => typeof id === 'string' && /^\d{17,20}$/.test(id)
  ? 'https://cdn.discordapp.com/emojis/' + id + '.webp?size=48' : undefined
export const raidRoleNames = ['Tanks','Healers','Melee','Ranged']
export const raidStatusNames = ['Bench','Late','Tentative']
