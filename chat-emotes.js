const chatEmotes = new Map();
const skLiveCatalogBase = 'https://sk-knower.com/sklive_api/read/';
let emoteMode = 'sk',
  emotePanel,
  emoteGrid,
  emoteSearch;
let emotePack = 'channel',
  emotePacks = [],
  emoteTabs;
// Fixed display heights: keep small pixel-art packs close to their intended scale.
function stickerSize(pack) {
  if (['hkg1', 'hkg2'].includes(pack)) return 32;
  if (['lomoreList', 'helloweenlomore', 'eventlistrnd2016', 'event2listRC2016', 'hiddenlist'].includes(pack)) return 70;
  if (/^Set[1-7]List$/.test(pack)) return 80;
  return 160;
}
function applyStickerSize(image, pack) {
  image.dataset.emotePack = pack || '';
  image.style.setProperty('--sk-emote-size', stickerSize(pack) + 'px');
}
function filteredEmotes(mode, pack, query = '') {
  return [...chatEmotes.values()].filter(
    (x) =>
      x.provider === mode &&
      (mode !== 'sk' || pack === 'all' || x.pack === pack) &&
      x.code.toLowerCase().includes(query.trim().toLowerCase())
  );
}
const twitchCollection = new Map();
const favouritePack = ':favourites';
const favouriteStorage = 'chick-emote-favourites';
let quickBar, quickToggle, draggedFavourite;
const selectedPacks = {sk:'channel', twitch:'all'};
function readFavourites() {
  try {
    const list = JSON.parse(localStorage.getItem(favouriteStorage));
    if (Array.isArray(list)) return [...new Set(list.filter(key => typeof key === 'string'))];
  } catch {}
  return [];
}
let favourites = readFavourites();
const favouriteKey = item => item.provider + ':' + item.code;
const pickerLabel = (en, zh) => document.documentElement.lang === 'en' ? en : zh;
function favouriteItems(query = '') {
  const search = query.trim().toLowerCase();
  return favourites.flatMap(key => {
    const catalogue = key.startsWith('twitch:') ? twitchCollection : chatEmotes;
    const item = catalogue.get(key.slice(key.indexOf(':') + 1));
    return item && favouriteKey(item) === key && item.code.toLowerCase().includes(search) ? [item] : [];
  });
}
function saveFavourites(next) {
  try { localStorage.setItem(favouriteStorage, JSON.stringify(next)); }
  catch {
    toast(pickerLabel('Could not save favourites.', '無法儲存最愛。'));
    return false;
  }
  favourites = next;
  drawQuickBar();
  return true;
}
function moveFavourite(key, target) {
  const from = favourites.indexOf(key), to = favourites.indexOf(target);
  if (from < 0 || to < 0 || from === to) return;
  const next = [...favourites];
  next.splice(from, 1);
  next.splice(to, 0, key);
  if (saveFavourites(next)) drawEmotes();
}
function drawQuickBar() {
  if (!quickBar) return;
  quickBar.replaceChildren();
  const enabled = quickToggle.getAttribute('aria-pressed') === 'true';
  quickBar.hidden = !enabled || !emotePanel.hidden;
  if (enabled) {
    for (const item of favouriteItems().slice(0, 7)) quickBar.append(emoteButton(item));
    if (!quickBar.childElementCount) quickBar.hidden = true;
  }
}
function drawEmoteTabs() {
  if (!emoteTabs) return;
  emoteTabs.replaceChildren();
  drawQuickBar();
  const packs = emoteMode === 'sk' ? emotePacks : [];
  for (const pack of [{id:favouritePack, label:'★ Favourites'}, { id: 'all', label: 'All' }, ...packs]) {
    const button = el('button', 'emote-pack' + (pack.id === emotePack ? ' active' : ''));
    button.type = 'button';
    button.setAttribute('aria-pressed', String(pack.id === emotePack));
    button.title = pack.label;
    if (pack.image) {
      const image = el('img');
      image.src = pack.image;
      image.alt = '';
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      button.append(image);
    }
    button.append(document.createTextNode(pack.label));
    button.onclick = () => {
      emotePack = selectedPacks[emoteMode] = pack.id;
      emoteGrid.scrollTop = 0;
      drawEmoteTabs();
      drawEmotes();
    };
    emoteTabs.append(button);
  }
}
function registerEmotes(items, provider) {
  for (const item of items || [])
    try {
      const u = new URL(item.url);
      if (u.protocol === 'https:' && typeof item.code === 'string' && item.code.length < 100)
        chatEmotes.set(item.code, { ...item, provider });
    } catch {}
}
function validSkLivePackId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_]{1,50}$/.test(value);
}
function normalizedSkLiveStickers(data, pack) {
  if (!validSkLivePackId(pack) || !Array.isArray(data?.[pack])) return [];
  const unique = new Map();
  for (const item of data[pack]) {
    if (item?.showicon !== 'true' || typeof item.alt !== 'string' ||
        !item.alt.length || item.alt.length >= 100 || typeof item.src !== 'string') continue;
    try {
      const url = new URL(item.src);
      if (url.protocol === 'https:' && !url.username && !url.password)
        unique.set(item.alt, { code: item.alt, url: url.href, pack });
    } catch {}
  }
  return [...unique.values()];
}
async function fetchSkLiveJson(path, query) {
  const url = new URL(path, skLiveCatalogBase);
  url.search = new URLSearchParams(query);
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw Error('SKLive catalog unavailable');
  return response.json();
}
async function synchronizeSkLiveStickers(bundled) {
  const metadata = await fetchSkLiveJson('skchat_set.php', { showset: 'public' });
  const publicPacks = Array.isArray(metadata?.set)
    ? metadata.set.filter((pack) => pack?.showset === 'true' && validSkLivePackId(pack.name)).slice(0, 50)
    : [];
  const results = await Promise.allSettled(
    publicPacks.map(async (pack) => ({
      metadata: pack,
      stickers: normalizedSkLiveStickers(
        await fetchSkLiveJson('skchat_icon.php', { set: pack.name }),
        pack.name
      )
    }))
  );
  const synchronized = new Map();
  for (const result of results)
    if (result.status === 'fulfilled' && result.value.stickers.length)
      synchronized.set(result.value.metadata.name, result.value);
  if (!synchronized.size) return;

  const merged = bundled.filter((item) => !synchronized.has(item.pack));
  for (const { stickers } of synchronized.values()) merged.push(...stickers);
  for (const [code, emote] of chatEmotes)
    if (emote.provider === 'sk') chatEmotes.delete(code);
  registerEmotes(merged, 'sk');

  const existing = new Map(emotePacks.map((pack) => [pack.id, pack]));
  for (const { metadata: pack, stickers } of synchronized.values()) {
    const current = existing.get(pack.name);
    const updated = {
      id: pack.name,
      label: current?.label || pack.dis || pack.name,
      image: pack.image || stickers[0].url,
      count: stickers.length
    };
    if (current) Object.assign(current, updated);
    else {
      emotePacks.push(updated);
      existing.set(updated.id, updated);
    }
  }
  refreshEmoteMessages();
  drawEmoteTabs();
  if (!emotePanel.hidden) drawEmotes();
}
function emoteParts(text) {
  const codes = [...chatEmotes.keys()].sort((a, b) => b.length - a.length);
  const parts = [];
  let plain = '',
    i = 0;
  while (i < text.length) {
    const code = codes.find(
      (c) =>
        text.startsWith(c, i) &&
        (chatEmotes.get(c).provider === 'sk' ||
          ((i === 0 || /\s/.test(text[i - 1])) &&
            (i + c.length === text.length || /\s/.test(text[i + c.length]))))
    );
    if (code) {
      if (plain) {
        parts.push({ text: plain });
        plain = '';
      }
      parts.push({ emote: chatEmotes.get(code) });
      i += code.length;
    } else {
      plain += text[i++];
    }
  }
  if (plain) parts.push({ text: plain });
  return parts;
}
function appendEmoteParts(span, text) {
  for (const part of emoteParts(text)) {
    if (part.text !== undefined) span.append(document.createTextNode(part.text));
    else {
      const image = el('img', 'chat-emote ' + part.emote.provider);
      if (part.emote.provider === 'sk') applyStickerSize(image, part.emote.pack);
      image.src = part.emote.url;
      image.alt = part.emote.code;
      image.title = part.emote.code;
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.onerror = () => image.replaceWith(document.createTextNode(part.emote.code));
      span.append(image);
    }
  }
}
function renderEmoteText(text) {
  const span = el('span', 'emote-text');
  const urlPattern = /https?:\/\/[^\s<>"'`]+/giu;
  let cursor = 0;
  for (const match of text.matchAll(urlPattern)) {
    let linkText = match[0];
    while (/[.,!?;:，。！？；：、]+$/u.test(linkText)) linkText = linkText.slice(0, -1);
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}'], ['（', '）'], ['【', '】']]) {
      while (linkText.endsWith(close) &&
        [...linkText].filter((char) => char === close).length > [...linkText].filter((char) => char === open).length)
        linkText = linkText.slice(0, -close.length);
    }
    if (!linkText) continue;
    let url;
    try { url = new URL(linkText); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password)
      continue;

    appendEmoteParts(span, text.slice(cursor, match.index));
    const link = el('a', 'chat-link');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer nofollow ugc';
    link.textContent = linkText;
    span.append(link);
    cursor = match.index + linkText.length;
  }
  appendEmoteParts(span, text.slice(cursor));
  return span;
}
function refreshEmoteMessages() {
  document.querySelectorAll('.bubble').forEach((b) => {
    const old = b.querySelector('.chat-body');
    if (old && b.dataset.text) {
      const content = renderChatContent(b.dataset.text);
      content.classList.add('chat-body');
      old.replaceWith(content);
    }
  });
}
function learnTwitchEmotes(text, tags) {
  if (!tags) return;
  const chars = Array.from(text);
  for (const group of tags.split('/')) {
    const [id, positions] = group.split(':');
    if (!/^[\w-]+$/.test(id || '') || !positions) continue;
    const [start, end] = positions.split(',')[0].split('-').map(Number);
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end >= chars.length
    )
      continue;
    registerEmotes(
      [
        {
          code: chars.slice(start, end + 1).join(''),
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/' + id + '/default/dark/2.0'
        }
      ],
      'twitch'
    );
  }
}
let twitchLoad = 0, twitchPickerState = 'guest';
function refreshTwitchPicker() {
  drawQuickBar();
  if (emotePanel && !emotePanel.hidden) drawEmotes();
}
function resetTwitchEmotes(state = 'guest') {
  twitchLoad++;
  twitchPickerState = state;
  twitchCollection.clear();
  for (const [code,item] of chatEmotes)
    if (item.provider === 'twitch') chatEmotes.delete(code);
  refreshTwitchPicker();
}
async function loadTwitchEmotes() {
  if (!token || !twitchUser) return;
  resetTwitchEmotes('loading');
  const generation = twitchLoad, user = twitchUser;
  const headers = {
    Authorization: 'Bearer ' + token,
    'Client-Id': window.CHICKTV_CONFIG.twitchClientId || saved('twitch-client', '')
  };
  async function get(path, params = {}) {
    if (generation !== twitchLoad) throw Error('Session changed');
    const response = await fetch('https://api.twitch.tv/helix/' + path + '?' + new URLSearchParams(params),
      {headers, signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('Twitch request failed');
    return response.json();
  }
  const host = (await get('users', {login:room}).catch(() => null))?.data?.[0];
  const profiles = new Map();
  if (host) profiles.set(host.id, host);
  const rows = [];
  let state = user.scopes?.includes('user:read:emotes') ? 'ready' : 'upgrade';
  if (state === 'ready') {
    const params = {user_id:user.user_id};
    if (host) params.broadcaster_id = host.id;
    const seen = new Set();
    try {
      while (true) {
        const page = await get('chat/emotes/user', params);
        rows.push(...page.data);
        const cursor = page.pagination?.cursor;
        if (!cursor) break;
        if (seen.has(cursor)) throw Error('Repeated cursor');
        seen.add(cursor);
        params.after = cursor;
      }
    } catch { state = 'retry'; }
  }
  if (state !== 'ready' && !rows.length) {
    const global = await get('chat/emotes/global').catch(() => null);
    if (global) rows.push(...global.data);
    if (host) {
      const channel = await get('chat/emotes', {broadcaster_id:host.id}).catch(() => null);
      if (channel) rows.push(...channel.data.map(item => ({...item, owner_id:host.id})));
    }
  }
  const owners = [...new Set(rows.map(x => x.owner_id).filter(id => id && id !== '0' && !profiles.has(id)))];
  for (let i = 0; i < owners.length; i += 100) {
    const batch = await get('users', owners.slice(i, i + 100).map(id => ['id',id])).catch(() => null);
    if (generation !== twitchLoad) return;
    for (const profile of batch?.data || []) profiles.set(profile.id, profile);
  }
  if (generation !== twitchLoad) return;
  for (const row of rows) {
    if (!row.name || !row.id) continue;
    const owner = row.owner_id || '0';
    const profile = profiles.get(owner);
    const item = {
      provider:'twitch', code:row.name, owner,
      channel:profile?.display_name || profile?.login || (owner === '0' ? '' : 'Twitch ' + owner),
      login:profile?.login || '',
      avatar:profile?.profile_image_url,
      url:'https://static-cdn.jtvnw.net/emoticons/v2/' + encodeURIComponent(row.id) + '/default/dark/2.0'
    };
    twitchCollection.set(item.code, item);
    chatEmotes.set(item.code, item);
  }
  twitchPickerState = state;
  refreshEmoteMessages();
  refreshTwitchPicker();
}
function twitchEntries(query) {
  const term = query.trim().toLowerCase();
  return [...twitchCollection.values()].filter(item =>
    [item.code, item.channel, item.login].some(value => value.toLowerCase().includes(term))
  ).sort((a,b) => Number(a.owner === '0') - Number(b.owner === '0') ||
    a.channel.localeCompare(b.channel) || a.owner.localeCompare(b.owner));
}
function drawTwitchNotice() {
  const notices = {
    guest: ['Connect to Twitch to load emotes.', login],
    upgrade: ['Reconnect Twitch for personal emotes', login],
    retry: ['Retry loading Twitch emotes', loadTwitchEmotes],
  };
  if (twitchPickerState === 'loading') emoteGrid.append(el('p', '', 'Loading emotes…'));
  const notice = notices[twitchPickerState];
  if (!notice) return;
  const button = el('button', 'emote-notice', notice[0]);
  button.type = 'button';
  button.onclick = notice[1];
  emoteGrid.append(button);
}
function twitchGroupHeading(item) {
  const heading = el('div', 'emote-owner');
  if (item.avatar?.startsWith('https://')) {
    const avatar = el('img');
    avatar.alt = '';
    avatar.loading = 'lazy';
    avatar.referrerPolicy = 'no-referrer';
    avatar.onerror = () => avatar.remove();
    avatar.src = item.avatar;
    heading.append(avatar);
  }
  heading.append(el('strong', '', item.channel || 'Global emotes'));
  return heading;
}
function insertChatEmote(code) {
  const input = $('#message'),
    start = input.selectionStart ?? input.value.length,
    end = input.selectionEnd ?? start;
  const insert = (start && !/\s/.test(input.value[start - 1]) ? ' ' : '') + code + ' ';
  if (input.value.length - (end - start) + insert.length > input.maxLength) return;
  input.setRangeText(insert, start, end, 'end');
  input.focus();
}
function emoteButton(item) {
    const b = el('button', 'emote-choice');
    b.type = 'button';
    b.title = item.code;
    b.setAttribute('aria-label', item.code);
    const img = el('img');
    img.src = item.url;
    img.alt = item.code;
    img.loading = 'lazy';
    img.draggable = false;
    img.referrerPolicy = 'no-referrer';
    b.append(img);
    b.onclick = () => insertChatEmote(item.code);
    return b;
}
function drawEmotes() {
  emoteGrid.replaceChildren();
  const query = emoteSearch.value.trim();
  const favouriteView = emotePack === favouritePack;
  quickToggle.hidden = !favouriteView;
  const grouped = !favouriteView && emoteMode === 'twitch';
  if (grouped) drawTwitchNotice();
  const entries = favouriteView ? favouriteItems(query) : grouped ? twitchEntries(query) : filteredEmotes(emoteMode, emotePack, query);
  let lastOwner;
  const selected = new Set(favourites);
  for (const item of entries) {
    if (grouped && lastOwner !== item.owner) {
      emoteGrid.append(twitchGroupHeading(item));
      lastOwner = item.owner;
    }
    const tile = el('div', 'emote-tile');
    const key = favouriteKey(item);
    const star = el('button', 'emote-star');
    star.type = 'button';
    function updateStar() {
      const active = selected.has(key);
      star.textContent = active ? '★' : '☆';
      star.title = active ? pickerLabel('Remove from favourites', '取消最愛') : pickerLabel('Add to favourites', '加入最愛');
      star.setAttribute('aria-label', star.title + ' ' + item.code);
      star.setAttribute('aria-pressed', String(active));
    }
    updateStar();
    star.onclick = () => {
      const remove = favourites.includes(key);
      if (!saveFavourites(remove ? favourites.filter(k => k !== key) : [...favourites, key])) return;
      toast(remove ? pickerLabel('Removed from favourites', '已取消最愛') : pickerLabel('Added to favourites', '已加入最愛'));
      if (favouriteView) return drawEmotes();
      if (remove) selected.delete(key); else selected.add(key);
      updateStar();
    };
    tile.oncontextmenu = event => { event.preventDefault(); star.click(); };
    if (favouriteView) {
      tile.draggable = true;
      tile.ondragstart = event => {
        draggedFavourite = key;
        event.dataTransfer.setData('text/plain', item.code);
        event.dataTransfer.effectAllowed = 'move';
      };
      tile.ondragover = event => {
        if (!draggedFavourite) return;
        event.preventDefault();
        tile.classList.add('drop-target');
      };
      tile.ondragleave = () => tile.classList.remove('drop-target');
      tile.ondragend = () => { draggedFavourite = null; };
      tile.ondrop = event => {
        event.preventDefault();
        tile.classList.remove('drop-target');
        moveFavourite(draggedFavourite, key);
        draggedFavourite = null;
      };
    }
    tile.append(emoteButton(item), star);
    emoteGrid.append(tile);
  }
  if (!entries.length && (!grouped || twitchPickerState === 'ready'))
    emoteGrid.append(
      el(
        'p',
        '',
        favouriteView && !favourites.length ? 'Click ☆ or right-click an emote to save it here.'
          : 'No matching emotes.'
      )
    );
}
document.addEventListener('DOMContentLoaded', async () => {
  const tools = el('div', 'emote-tools');
  emotePanel = el('section', 'emote-panel');
  emotePanel.hidden = true;
  emotePanel.setAttribute('aria-label', 'Emote picker');
  emoteSearch = el('input');
  emoteSearch.placeholder = 'Search emotes…';
  emoteSearch.setAttribute('aria-label', 'Search emotes');
  emoteSearch.oninput = drawEmotes;
  const header = el('div', 'emote-header');
  const heading = el('strong');
  const close = el('button', 'emote-close', '×');
  close.setAttribute('aria-label', pickerLabel('Close', '關閉'));
  close.title = close.getAttribute('aria-label');
  close.type = 'button';
  close.onclick = () => { emotePanel.hidden = true; drawQuickBar(); };
  quickBar = el('div', 'emote-quick');
  quickToggle = el('button', 'emote-quick-toggle', 'Quick bar');
  quickToggle.type = 'button';
  quickToggle.hidden = true;
  quickToggle.setAttribute('aria-pressed', String(saved('chick-emote-quick', false) === true));
  quickToggle.onclick = () => {
    const enabled = quickToggle.getAttribute('aria-pressed') !== 'true';
    try { localStorage.setItem('chick-emote-quick', JSON.stringify(enabled)); }
    catch { toast(pickerLabel('Could not save settings.', '無法儲存設定。')); return; }
    quickToggle.setAttribute('aria-pressed', String(enabled));
    drawQuickBar();
  };
  emoteGrid = el('div', 'emote-grid');
  emoteTabs = el('div', 'emote-tabs');
  emoteTabs.setAttribute('aria-label', 'Emote packs');
  header.append(heading, quickToggle, close);
  emotePanel.append(header, emoteTabs, emoteSearch, emoteGrid);
  for (const [provider, label] of [
    ['twitch', '☻ Twitch emotes'],
    ['sk', '🎮 SKLive emotes']
  ]) {
    const b = el('button', '', label);
    b.type = 'button';
    b.onclick = () => {
      emoteMode = provider;
      heading.textContent = label;
      emotePack = selectedPacks[provider];
      emoteTabs.scrollLeft = emoteGrid.scrollTop = 0;
      emoteSearch.value = '';
      emotePanel.hidden = false;
      drawEmoteTabs();
      drawEmotes();
    };
    tools.append(b);
  }
  $('#send-form').before(tools, emotePanel, quickBar);
  drawQuickBar();
  try {
    const r = await fetch(new URL('sk-emotes.json', document.baseURI));
    if (r.ok) {
      const bundled = await r.json();
      registerEmotes(bundled, 'sk');
      try {
        const packs = await fetch(new URL('sk-emote-packs.json', document.baseURI));
        if (packs.ok) emotePacks = await packs.json();
      } catch {}
      refreshEmoteMessages();
      drawEmoteTabs();
      if (!emotePanel.hidden) drawEmotes();
      void synchronizeSkLiveStickers(bundled).catch(() => {});
    }
  } catch {}
});
