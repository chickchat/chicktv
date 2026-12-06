import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const features=fs.readFileSync(new URL('../features.js',import.meta.url),'utf8');
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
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
    fanverseWatchUrl: () => null,
    sourceUrl: (channel) => channel.url,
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

test('offline confirmation drops only that channel from the waiting popup queue', () => {
  const onlineAlertQueue = [{key:'a'}, {key:'b'}, {key:'a'}];
  const context = vm.createContext({onlineAlertQueue});
  vm.runInContext(features.slice(features.indexOf('function discardQueuedOnlineAlerts'), features.indexOf('function showOnlineAlert')), context);
  context.discardQueuedOnlineAlerts('a');
  assert.deepEqual(onlineAlertQueue, [{key:'b'}]);
});
