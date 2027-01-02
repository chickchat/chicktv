import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../chat-emotes.js', import.meta.url), 'utf8');
test('Twitch picker follows cursors, resolves owners, isolates chat and supports legacy sessions', async () => {
  const calls = [];
  const ctx = vm.createContext({
    URLSearchParams, AbortSignal, token:'mock', room:'room',
    twitchUser:{user_id:'12',scopes:['user:read:emotes']},
    window:{CHICKTV_CONFIG:{twitchClientId:'mock'}},
    document:{addEventListener(){},querySelectorAll:()=>[]},
    fetch:async input=>{
      const url = new URL(input);
      calls.push(url);
      let body;
      if (url.searchParams.has('login')) body = {data:[{id:'42',login:'room'}]};
      else if (url.pathname.endsWith('/users')) body = {data:[{id:'7',login:'bird',display_name:'小鳥',profile_image_url:'https://example.com/icon'}]};
      else if (url.pathname.endsWith('/user')) body = url.searchParams.has('after')
        ? {data:[{id:'2',name:'Wave',owner_id:'7'}]}
        : {data:[{id:'1',name:'Smile',owner_id:''}],pagination:{cursor:'next+'}};
      else body = {data:[]};
      return {ok:true,json:async()=>body};
    },
  });
  vm.runInContext(source,ctx);
  await ctx.loadTwitchEmotes();
  assert.equal(calls[1].searchParams.get('user_id'),'12');
  assert.equal(calls[1].searchParams.get('broadcaster_id'),'42');
  assert.equal(calls[2].searchParams.get('after'),'next+');
  assert.equal(calls[3].searchParams.get('id'),'7');
  ctx.learnTwitchEmotes('Other','3:0-4');
  assert.deepEqual(Array.from(ctx.twitchEntries(''), x=>x.code),['Wave','Smile']);
  for (const query of ['BIRD','小鳥','wav'])
    assert.equal(ctx.twitchEntries(query)[0].avatar,'https://example.com/icon');
  ctx.twitchUser.scopes = ['chat:read','chat:edit'];
  await ctx.loadTwitchEmotes();
  assert.equal(vm.runInContext('twitchPickerState',ctx),'upgrade');
  assert.equal(ctx.twitchEntries('').length,0);
  assert.equal(calls.filter(url=>url.pathname.endsWith('/user')).length,2);
});
test('favourites persist across reloads, search both providers and use refreshed images', () => {
  const storage = new Map();
  const chatEmotes = new Map([
    ['Bear', {code:'Bear', provider:'sk', url:'old'}],
    ['Wave', {code:'Wave', provider:'twitch'}],
  ]);
  const load = () => {
    const ctx = vm.createContext({chatEmotes, twitchCollection:new Map([['Wave',chatEmotes.get('Wave')]]), localStorage:{
      getItem:key=>storage.get(key), setItem:(key,value)=>storage.set(key,value),
    }});
    vm.runInContext(source.slice(source.indexOf('const favouritePack'), source.indexOf('function drawEmoteTabs')),ctx);
    ctx.drawEmotes = () => {};
    return ctx;
  };
  const page = load();
  page.saveFavourites(['sk:Bear','twitch:Wave']);
  page.moveFavourite('twitch:Wave','sk:Bear');
  const restored = load();
  assert.deepEqual(Array.from(restored.favouriteItems(), x=>x.code), ['Wave','Bear']);
  chatEmotes.get('Bear').url = 'new';
  assert.equal(restored.favouriteItems(' BEA ')[0].url, 'new');
  chatEmotes.delete('Bear');
  assert.equal(restored.favouriteItems().length, 1);
  restored.saveFavourites([]);
  assert.equal(load().favouriteItems().length, 0);
});
const synchronization = source.slice(
  source.indexOf('function validSkLivePackId('),
  source.indexOf('function emoteParts(')
);

test('SKLive synchronization replaces updated packs and keeps bundled fallbacks', async () => {
  const bundled = [
    { code: 'old', url: 'https://sk-knower.com/old.png', pack: 'known' },
    { code: 'fallback', url: 'https://sk-knower.com/fallback.png', pack: 'failed' },
    { code: 'historic', url: 'https://sk-knower.com/historic.png', pack: 'historic' }
  ];
  const chatEmotes = new Map([
    ['old', { ...bundled[0], provider: 'sk' }],
    ['fallback', { ...bundled[1], provider: 'sk' }],
    ['historic', { ...bundled[2], provider: 'sk' }],
    ['twitch', { code: 'twitch', url: 'https://example.com/twitch.png', provider: 'twitch' }]
  ]);
  const emotePacks = [
    { id: 'known', label: 'Known', image: 'https://sk-knower.com/old.png', count: 1 },
    { id: 'failed', label: 'Failed', image: 'https://sk-knower.com/fallback.png', count: 1 },
    { id: 'historic', label: 'Historic', image: 'https://sk-knower.com/historic.png', count: 1 }
  ];
  const responses = new Map([
    ['skchat_set.php', { set: [
      { name: 'known', dis: 'Known upstream', image: '', showset: 'true' },
      { name: 'new_pack', dis: 'New pack', image: '', showset: 'true' },
      { name: 'failed', dis: 'Failed', image: '', showset: 'true' }
    ] }],
    ['known', { known: [{ alt: 'updated', src: 'https://sk-knower.com/updated.gif', showicon: 'true' }] }],
    ['new_pack', { new_pack: [{ alt: 'new', src: 'https://sk-knower.com/new.png', showicon: 'true' }] }]
  ]);
  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortSignal,
    skLiveCatalogBase: 'https://sk-knower.com/sklive_api/read/',
    chatEmotes,
    emotePacks,
    emotePanel: { hidden: true },
    refreshEmoteMessages() {},
    drawEmoteTabs() {},
    drawEmotes() {},
    registerEmotes(items, provider) {
      for (const item of items) chatEmotes.set(item.code, { ...item, provider });
    },
    fetch: async (url) => {
      const request = new URL(url);
      const key = request.pathname.endsWith('skchat_set.php')
        ? 'skchat_set.php'
        : request.searchParams.get('set');
      if (!responses.has(key)) throw Error('unavailable');
      return { ok: true, json: async () => responses.get(key) };
    }
  });
  vm.runInContext(synchronization, context);
  await context.synchronizeSkLiveStickers(bundled);

  assert.equal(chatEmotes.has('old'), false);
  assert.equal(chatEmotes.get('updated').pack, 'known');
  assert.equal(chatEmotes.get('new').pack, 'new_pack');
  assert.equal(chatEmotes.get('fallback').pack, 'failed');
  assert.equal(chatEmotes.get('historic').pack, 'historic');
  assert.equal(chatEmotes.get('twitch').provider, 'twitch');
  assert.deepEqual(
    emotePacks.map(({ id, label, count }) => ({ id, label, count })),
    [
      { id: 'known', label: 'Known', count: 1 },
      { id: 'failed', label: 'Failed', count: 1 },
      { id: 'historic', label: 'Historic', count: 1 },
      { id: 'new_pack', label: 'New pack', count: 1 }
    ]
  );
});
