import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const features=fs.readFileSync(new URL('../features.js',import.meta.url),'utf8');
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
test('a pin missing at startup returns when shared channels arrive in a different order', async () => {
  const pins = ['a','b','c','d'].map(key=>({key,includeOffline:key==='d'}));
  const channels = pins.map(({key})=>({key}));
  const ctx = vm.createContext({
    saved:()=>pins, channels:channels.slice(0,3), channelKey:c=>c.key, screenChannelKey:c=>c.key,
    screens:[0], communityEnabled:true, communityEndpoint:()=>'', AbortSignal,
    fetch:async()=>({ok:true,json:async()=>({shared:[...channels].reverse()})}),
    renderScreens(){}, renderTabs(){}, syncNotificationMonitor(){},
  });
  vm.runInContext(app.slice(app.indexOf('const missingPinKeys'),app.indexOf('function updateScreenPin')) +
    features.slice(features.indexOf('let communityRefreshBusy'),features.indexOf('async function initFeatures')),ctx);
  ctx.restorePinnedScreens();
  assert.equal(ctx.screens.length,3);
  await ctx.refreshCommunity();
  assert.deepEqual([...ctx.screens],[3,2,1,0]);
  assert.deepEqual([...ctx.screenPinnedKeys],['a','b','c','d']);
  assert.equal(ctx.screenIncludeOffline[3],true);
  assert.equal(ctx.screenPinned[3],true);
});
const fallbackCode=app.slice(app.indexOf('const playbackCooldowns'),app.indexOf('function renderPinnedReplacements('));
test('saved online alerts survive refresh; only an offline observation re-arms them',()=>{
  let alerts=0;
  const context={channelKey:c=>c.key,liveStates:new Map(),notifiedOnline:new Set(['twitch:sample']),subscriptions:new Set(['twitch:sample']),desktopAlerts:new Set(),discardQueuedOnlineAlerts(){},saveNotifiedOnline(){},alertText:()=>'',showOnlineAlert(){alerts++}};
  vm.createContext(context);
  vm.runInContext(features.slice(features.indexOf('function recordAvailability('),features.indexOf('const liveStates =')),context);
  const c={key:'twitch:sample'};
  context.recordAvailability(c,true,true);context.recordAvailability(c,true,false);
  assert.equal(alerts,0);
  context.recordAvailability(c,false,false);context.recordAvailability(c,true,false);context.recordAvailability(c,true,false);
  assert.equal(alerts,1);
});
test('availability checks execute sequentially even when startup requests overlap',async()=>{
  let active=0,max=0;
  const context={runAvailabilityCheck:async()=>{active++;max=Math.max(max,active);await new Promise(resolve=>setTimeout(resolve,5));active--;}};
  vm.createContext(context);
  vm.runInContext(features.slice(features.indexOf('let availabilityQueue'),features.indexOf('async function runAvailabilityCheck')),context);
  await Promise.all([context.checkAvailability(true),context.checkAvailability(false)]);
  assert.equal(max,1);
});
test('a pinned channel can be replaced when it goes offline after startup',()=>{
  const channels=[{key:'original'},{key:'replacement'}];
  const states=new Map([['original',true],['replacement',true]]);
  const context={channels,screens:[0],screenPinned:[true],screenPinnedKeys:['original'],pinnedFallbackEnabled:true,screenChannelKey:c=>c.key,channelKey:c=>c.key,liveStates:states,renderScreens(){},renderTabs(){},renderPinnedReplacements(){}};
  vm.createContext(context);
  vm.runInContext(fallbackCode,context);
  context.applyPinnedFallback();assert.equal(context.screens[0],0);
  states.set('original',false);context.applyPinnedFallback();assert.equal(context.screens[0],1);
  assert.equal(context.screenPinnedKeys[0],'original');
});
test('restored pins wait for nearby candidates, then take distinct replacements in screen order',()=>{
  const channels=['乳宮','eunyoung','1004','口罩小姐','まいまい','nicolet','far'].map(key=>({key}));
  const states=new Map([['乳宮',false],['eunyoung',false],['1004',false],['far',true]]);
  const context={channels,screens:[1,0,2],screenPinned:[true,true,true],
    screenPinnedKeys:['eunyoung','乳宮','1004'],pinnedFallbackEnabled:true,
    screenChannelKey:c=>c.key,channelKey:c=>c.key,liveStates:states,
    renderScreens(){},renderTabs(){},renderPinnedReplacements(){}};
  vm.createContext(context);
  vm.runInContext(fallbackCode+'\ninitialPinCheckPending = true;',context);
  context.applyPinnedFallback();
  assert.deepEqual(context.screens,[1,0,2]);
  for(const key of ['口罩小姐','まいまい','nicolet']) states.set(key,true);
  vm.runInContext('initialPinCheckPending = false; applyPinnedFallback();',context);
  assert.deepEqual(context.screens,[3,4,5]);
});
test('an offline replacement hands a pinned screen to the next online channel',()=>{
  const channels=['original','first','second','third'].map(key=>({key}));
  const states=new Map([['original',false],['first',true],['second',true],['third',true]]);
  const context={channels,screens:[0],screenPinned:[true],screenPinnedKeys:['original'],pinnedFallbackEnabled:true,screenChannelKey:c=>c.key,channelKey:c=>c.key,liveStates:states,renderScreens(){},renderTabs(){},renderPinnedReplacements(){}};
  vm.createContext(context);
  vm.runInContext(fallbackCode,context);
  context.applyPinnedFallback();assert.equal(context.screens[0],1);
  states.set('first',false);context.applyPinnedFallback();assert.equal(context.screens[0],2);
  states.set('second',false);context.applyPinnedFallback();assert.equal(context.screens[0],3);
  assert.equal(context.screenPinnedKeys[0],'original');
  states.set('third',false);context.applyPinnedFallback();assert.equal(context.screens[0],3,'keep the current screen when no online choice exists');
  states.set('original',true);context.applyPinnedFallback();assert.equal(context.screens[0],0,'return to the original when it is the only online choice');
});
test('replacement handoff preserves another screen and a working replacement',()=>{
  const channels=['original','first','second','other'].map(key=>({key}));
  const states=new Map([['original',false],['first',false],['second',true],['other',true]]);
  const context={channels,screens:[1,2],screenPinned:[true,false],screenPinnedKeys:['original',null],pinnedFallbackEnabled:true,screenChannelKey:c=>c.key,channelKey:c=>c.key,liveStates:states,renderScreens(){},renderTabs(){},renderPinnedReplacements(){}};
  vm.createContext(context);
  vm.runInContext(fallbackCode,context);
  context.applyPinnedFallback();assert.deepEqual(context.screens,[3,2]);
  states.set('original',true);context.applyPinnedFallback();assert.deepEqual(context.screens,[3,2],'do not interrupt a live replacement');
});
test('persistent playback failure skips channels still reported live and keeps the pin', async () => {
  const channels = ['original', 'first', 'second'].map(key => ({key}));
  const liveStates = new Map(channels.map(c => [c.key, true]));
  const timers = [];
  const mounts = [];
  const context = vm.createContext({
    channels, liveStates, screens: [0], screenPinned: [true], screenPinnedKeys: ['original'],
    pinnedFallbackEnabled: true, screenChannelKey: c => c.key, channelKey: c => c.key,
    renderScreens() {}, renderTabs() {}, renderPinnedReplacements() {},
    fetch: async () => ({ok: true, json: async () => ({isLive: true})}),
    statusProvider: () => null,
    goshEndpoint: () => 'https://example.test/api/gosh',
    recordAvailability(c, live) { liveStates.set(c.key, live); },
    setTimeout(fn) { timers.push(fn); },
    mountPlayer(...args) { mounts.push(args); },
    URL, AbortSignal,
  });
  vm.runInContext(fallbackCode + app.slice(app.indexOf('const playbackRetryDelay'), app.indexOf('async function mountPlayer(')), context);
  const original = Object.assign(channels[0], {platform: 'm3u8'});
  const wrap = {isConnected: true};
  let failed = true;
  await context.handlePlaybackFailure(original, wrap, 0, false, () => failed);
  failed = false;
  timers.shift()();
  assert.equal(mounts.length, 0, 'a recovery cancels the pending retry');
  await context.handlePlaybackFailure(original, wrap, 0, false, () => true);
  timers.shift()();
  assert.equal(mounts[0][3], true);
  await context.handlePlaybackFailure(original, wrap, 0, true, () => true);
  assert.equal(context.screens[0], 1);
  await context.handlePlaybackFailure(channels[1], wrap, 0, true, () => true);
  assert.equal(context.screens[0], 2);
  assert.equal(context.screenPinnedKeys[0], 'original');
  assert.equal(liveStates.get('original'), true);
});
test('SOOP retry removes the failed iframe before mounting its replacement', async () => {
  const failedFrame = { id: 'failed' };
  const wrap = {
    children: [failedFrame],
    replacements: 0,
    replaceChildren() { this.children = []; this.replacements++; },
    append(node) { this.children.push(node); },
    classList: { add() {} },
  };
  const channel = {
    displayname: 'SOOP sample',
    platform: 'embed',
    url: 'https://play.sooplive.com/sample/embed'
  };
  const context = vm.createContext({
    URL,
    channels: [channel],
    screens: [0],
    el: (tag) => ({ tag }),
    providerPlayerUrl: (url) => url,
    statusProvider: () => ({ provider: 'soop', id: 'sample' }),
  });
  vm.runInContext(
    app.slice(app.indexOf('async function mountPlayer('), app.indexOf('window.addEventListener("message"')),
    context
  );
  await context.mountPlayer(channel, wrap, 0, true);
  assert.equal(wrap.replacements, 1);
  assert.equal(wrap.children.length, 1);
  assert.notEqual(wrap.children[0], failedFrame);
  assert.equal(wrap.children[0].src, channel.url);
});

test('undismissed alerts survive offline, backgrounding and reload, newest first', () => {
  const storage = new Map(), receipts = [];
  const document = {hidden:false, body:{append(){}}};
  const dialog = {
    dataset:{},
    append(title, message, button) { Object.assign(this, {title, message, button}); },
    querySelector(selector) { return selector === 'h2' ? this.title : this.message; },
    addEventListener(name, fn) { this[name] = fn; },
    showModal() { assert.ok(!this.open); this.open = true; },
    close() { this.open = false; },
  };
  function load() {
    dialog.open = false;
    const context = vm.createContext({
      document, el:tag => tag === 'dialog' ? dialog : {setAttribute(){}},
      sessionStorage:{getItem:k=>storage.get(k), setItem:(k,v)=>storage.set(k,v)},
      window:{postMessage:m=>receipts.push(m.id)}, location:{origin:'test'},
      channelKey:c=>c.key, liveStates:new Map(), notifiedOnline:new Set(),
      subscriptions:new Set(['A','B']), desktopAlerts:new Set(), alertText:c=>c.key,
      saveNotifiedOnline(){},
    });
    vm.runInContext(features.slice(features.indexOf('const onlineAlertStack'), features.indexOf('function notificationMonitorChannel')) +
      features.slice(features.indexOf('function restoreOnlineAlerts'), features.indexOf('function saveNotifiedOnline')) +
      features.slice(features.indexOf('function recordAvailability('), features.indexOf('const liveStates =')), context);
    context.displayNextOnlineAlert();
    return context;
  }
  const page = load();
  page.recordAvailability({key:'A'}, true);
  page.recordAvailability({key:'B'}, true);
  page.recordAvailability({key:'B'}, false);
  assert.equal(dialog.message.textContent, 'B');
  document.hidden = true;
  page.showOnlineAlert('C','c');
  page.showOnlineAlert('D','d');
  document.hidden = false;
  page.displayNextOnlineAlert();
  assert.equal(dialog.message.textContent, 'D');
  assert.match(dialog.title.textContent, /\(4\)/);
  load();
  assert.deepEqual(receipts, []);
  for (const expected of ['D','C','B','A']) {
    assert.ok(dialog.open);
    assert.equal(dialog.message.textContent, expected);
    dialog.button.onclick();
  }
  assert.deepEqual(receipts, ['d','c']);
  assert.equal(dialog.open, false);
  load();
  assert.equal(dialog.open, false);
});
