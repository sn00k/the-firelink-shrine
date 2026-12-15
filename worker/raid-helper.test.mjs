import test from 'node:test'
import assert from 'node:assert/strict'
import { asRaidEvent, mergeBonfireEvents, readRaidEvents } from './raid-helper.ts'

const guild = '100000000000000001', channel = '100000000000000002', id = '100000000000000003'
const other = '100000000000000004', bot = '579155972115660803'
const now = 1797350000000
const raid = { id, serverId: guild, channelId: channel, startTime: now / 1000 + 300, title: 'Mount Hyjal', description: 'Private text',
  signUps: [
    { className: 'Mage', userId: '100000000000000011', name: 'Private name', status: 'primary' },
    { className: 'Mage', userId: '100000000000000012', status: 'primary' },
    { className: 'Mage', userId: '100000000000000012', status: 'primary' },
    { className: 'Warrior', userId: '100000000000000013', status: 'primary' },
    { className: 'Tentative', userId: '100000000000000014', status: 'primary' },
    { className: 'Absence', userId: '100000000000000015', status: 'primary' },
    { className: 'Hunter', userId: '100000000000000016', status: 'secondary' },
  ] }

test('raid record publishes only class totals, rejects wrong guild/channel and expired events', () => {
  const clean = asRaidEvent(raid, guild, channel, id, now)
  assert.deepEqual(clean.classes, [{name:'Mage',count:2},{name:'Warrior',count:1}])
  assert.equal(clean.source,'raid-helper')
  assert.equal(clean.url,'https://discord.com/channels/' + guild + '/' + channel + '/' + id)
  assert.doesNotMatch(JSON.stringify(clean), /100000000000000011|Private/)
  assert.equal(asRaidEvent(raid, guild, other, id, now),null)
  assert.equal(asRaidEvent(raid, other, channel, id, now),null)
  assert.equal(asRaidEvent(raid, guild, channel, id, now+400000),null)
  assert.equal(asRaidEvent({...raid,canceled:true}, guild, channel, id, now),null)
})

test('discover only messages from Raid-Helper in the exact configured guild channel', async () => {
  const requests = []
  const read = async path => path.includes('/messages?') ? [
    { id, channel_id: channel, author: {id:bot,bot:true} },
    { id:other, channel_id: channel, author: {id:other,bot:false}, content:'raid-helper link' },
    { id:other, channel_id: other, author: {id:bot,bot:true} },
  ] : {id:channel,guild_id:guild,type:0}
  const send = async (url, opts) => {
    requests.push(url)
    assert.equal(opts.headers,undefined)
    assert.equal(opts.redirect,'manual')
    return Response.json(raid)
  }
  assert.deepEqual(await readRaidEvents(guild,undefined,read,now,send),[])
  const raids = await readRaidEvents(guild,channel,read,now,send)
  assert.equal(raids.length,1)
  assert.deepEqual(requests,['https://raid-helper.dev/api/v4/events/'+id])
  const normal = {title:'Julhäng', startsAt:new Date(now+10000).toISOString(), url:'native'}
  assert.deepEqual(mergeBonfireEvents([normal],raids).map(x=>x.title),['Julhäng','Mount Hyjal'])
  assert.deepEqual(await readRaidEvents(guild,channel,read,now,async()=>new Response(null,{status:503})),[])
})

test('aggregate composition uses template metadata only and normalized explicit roles', () => {
  const clean = asRaidEvent({
    ...raid, classes: [{ name: 'Mage', emoteId: '579532030161977355', specs: [
      { name: 'Arcane', emoteId: '637564231545389056' },
    ] }, { name: 'Warrior', emoteId: 'https://not-an-icon.invalid' }],
    roles: [{ name: 'Ranged', emoteId: '592446395596931072' }, { name: 'Dps', emoteId: '592446395596931073' }],
    signUps: [
      { className: 'Mage', specName: 'Arcane', roleName: 'Ranged', userId: '100000000000000011', status: 'primary' },
      { className: 'Mage', specName: 'Arcane', roleName: 'Ranged', userId: '100000000000000011', status: 'primary' },
      { className: 'Mage', specName: 'Private label', roleName: 'Dps', userId: '100000000000000012', status: 'primary' },
      { className: 'Warrior', specName: 'Protection', roleName: 'Tank', userId: '100000000000000013', status: 'secondary' },
      { className: 'Warrior', specName: 'Protection', roleName: 'Tank', userId: '100000000000000014', status: 'primary' },
      { className: 'Priest', specName: 'Holy', roleName: 'Healers', userId: '100000000000000015' },
    ],
  }, guild, channel, id, now)
  assert.deepEqual(clean.classes, [
    { name: 'Mage', count: 2, iconId: '579532030161977355', specs: [{ name: 'Arcane', count: 1, iconId: '637564231545389056' }] },
    { name: 'Warrior', count: 1, specs: [{ name: 'Protection', count: 1 }] },
  ])
  assert.deepEqual(clean.roles, [
    { name: 'Tanks', count: 1 }, { name: 'Healers', count: 0 }, { name: 'Melee', count: 0 },
    { name: 'Ranged', count: 1, iconId: '592446395596931072' },
  ])
  assert.equal(clean.confirmedCount, 3)
  assert.doesNotMatch(JSON.stringify(clean), /10000000000000001[1-5]|Private label|592446395596931073/)
})

test('only bench, late and tentative are published once, separately from confirmed', () => {
  const signup = (key, values) => ({ userId: '10000000000000002' + key, ...values })
  const result = asRaidEvent({
    ...raid, classes: [
      { cName: 'Late', name: 'Late', type: 'default', emoteId: '1551909947820998698' },
      { cName: 'Bench', name: 'Bench', type: 'default', emoteId: '1551909915155767378' },
      { cName: 'Tentative', name: 'Tentative', type: 'default', emoteId: '1551909992901378171' },
      { cName: 'Absence', name: 'Absence', type: 'default', emoteId: '1551910028926124052' },
    ],
    signUps: [
      signup(1, { className: 'Mage', specName: 'Arcane', roleName: 'Ranged', status: 'primary' }),
      signup(1, { className: 'Late', status: 'default' }),
      signup(1, { className: 'Late', status: 'default' }),
      signup(2, { className: 'Warrior', type: 'Bench', status: 'primary' }),
      signup(3, { className: 'Mage', status: 'tentative' }),
      signup(4, { className: 'Bench', status: 'secondary' }),
      signup(5, { className: 'Tentative', status: 'primary' }),
      signup(5, { className: 'Absence', status: 'default' }),
      signup(6, { className: 'Mage', specName: 'Arcane', roleName: 'Ranged', status: 'primary' }),
    ],
  }, guild, channel, id, now)
  assert.deepEqual(result.statuses, [
    { name: 'Bench', count: 1, iconId: '1551909915155767378' },
    { name: 'Late', count: 1, iconId: '1551909947820998698' },
    { name: 'Tentative', count: 1, iconId: '1551909992901378171' },
  ])
  assert.equal(result.confirmedCount, 1)
  assert.deepEqual(result.classes, [{ name: 'Mage', count: 1, specs: [{ name: 'Arcane', count: 1 }] }])
  assert.equal(result.roles.find(r => r.name === 'Ranged').count, 1)
  assert.doesNotMatch(JSON.stringify(result), /10000000000000002|Absence|1551910028926124052/)
  assert.equal(asRaidEvent({ ...raid, signUps: [
    signup(4, { className: 'Bench', status: 'secondary' }),
    signup(5, { className: 'Absence', status: 'default' }),
  ] }, guild, channel, id, now).statuses, undefined)
})

test('WoW Forever role-first signups count even when the API labels the role DPS', () => {
  const signup = (key, values) => ({ userId: '10000000000000003' + key, status: 'primary', ...values })
  const input = {
    ...raid, templateId: 'wowforever',
    classes: [{ name: 'Ranged', emoteId: '592446395596931072', specs: [
      { name: 'Affliction', emoteId: '637564406984867861' },
      { name: 'Beastmastery', emoteId: '1563746599866335233' },
    ] }, { name: 'Tank', specs: [
      { name: 'Protection1', emoteId: '637564297647489034' },
      { name: 'Protection', emoteId: '111111111111111111' },
    ] }],
    signUps: [
      signup(1, { className: 'Ranged', specName: 'Affliction', roleName: 'Dps', name: 'Private' }),
      signup(1, { className: 'Ranged', specName: 'Affliction', roleName: 'Dps' }),
      signup(2, { className: 'Ranged', specName: 'Beastmastery', roleName: 'Dps' }),
      signup(3, { className: 'Tank', specName: 'Protection1', roleName: 'Tanks' }),
      signup(4, { className: 'Tank', specName: 'Protection', roleName: 'Tanks' }),
      signup(5, { className: 'Ranged', specName: 'Affliction', roleName: 'Dps', status: 'secondary' }),
      signup(6, { className: 'Late', status: 'default' }),
    ],
  }
  const clean = asRaidEvent(input, guild, channel, id, now)
  assert.equal(clean.confirmedCount, 4)
  assert.deepEqual(clean.roles, [
    { name: 'Tanks', count: 2 }, { name: 'Healers', count: 0 }, { name: 'Melee', count: 0 },
    { name: 'Ranged', count: 2, iconId: '592446395596931072' },
  ])
  assert.deepEqual(clean.classes, [
    { name: 'Hunter', count: 1, specs: [{ name: 'Beast Mastery', count: 1, iconId: '1563746599866335233' }] },
    { name: 'Paladin', count: 1, specs: [{ name: 'Protection', count: 1, iconId: '637564297647489034' }] },
    { name: 'Warlock', count: 1, specs: [{ name: 'Affliction', count: 1, iconId: '637564406984867861' }] },
  ])
  assert.deepEqual(clean.statuses, [{ name: 'Late', count: 1 }])
  assert.doesNotMatch(JSON.stringify(clean), /10000000000000003|Private/)
  assert.equal(asRaidEvent({ ...input, templateId: 'other' }, guild, channel, id, now).confirmedCount, 0)
})
