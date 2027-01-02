import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../chat-media.js', import.meta.url), 'utf8');
const chat = vm.createContext({
  URL, document: { addEventListener() {} },
  el(tag, cls, textContent) {
    return {tag, textContent, children: [], setAttribute() {}, remove() {},
      append(node) { this.children.push(node); }};
  }
});
vm.runInContext(source, chat);

test('SKLive preview keeps surrounding text and opens the original in a new tab', () => {
  const body = chat.renderChatContent('sk傻魚brain [s]sk:vraUdB8vSU[e] hello');
  const [before, link, after] = body.children;
  assert.equal(before.textContent, 'sk傻魚brain ');
  assert.equal(after.textContent, ' hello');
  assert.equal(link.href, 'https://i.skknower.com/vraUdB8vSU');
  assert.equal(link.target, '_blank');
  const image = link.children[0];
  assert.equal(image.src, 'https://i.skknower.com/p/vraUdB8vSU');
  assert.equal(image.referrerPolicy, 'no-referrer');
  image.onerror();
  assert.equal(link.textContent, 'Open image ↗');
});

test('invalid SKLive paths stay plain text and signed image links remain intact', () => {
  for (const id of ['', '../file', 'id?test', 'x'.repeat(65)])
    assert.equal(chat.chatMedia('[s]sk:' + id + '[e]'), null);
  const url = 'https://example.org/a.jpg?sig=abc&v=2';
  assert.equal(chat.chatMedia('[s]' + url + '[e]').url, url);
});
