import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

for (const [mode, base] of [['pages', '/roux-web/'], ['browser', './']]) {
  test(mode + ' is a static app with locally served browser dependencies', () => {
    const dir = 'dist/' + mode + '/';
    const html = readFileSync(dir + 'index.html', 'utf8');
    assert.match(html, /Content-Security-Policy/);
    for (const [, href] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      assert.ok(href.startsWith(base), href);
      assert.ok(existsSync(dir + href.slice(base.length)), href);
    }
    const names = readdirSync(dir + 'assets');
    assert.ok(names.some(name => name.endsWith('.wasm')));
    const code = names.filter(name => name.endsWith('.js'))
      .map(name => readFileSync(dir + 'assets/' + name, 'utf8')).join('\n');
    assert.doesNotMatch(code, /\/api\/events|['"`]\/api\/['"`]|ROUX_CONFIG|node:fs|node:net/);
    assert.match(code, /Grpc-Metadata-macaroon/);
    assert.match(code, /roux-vault-v1/);
  });
}

test('Node client stays separate from standalone wallet credentials', () => {
  const dir = 'dist/web/assets/';
  assert.ok(!readdirSync(dir).some(name => name.endsWith('.wasm')));
  const code = readdirSync(dir).filter(name => name.endsWith('.js'))
    .map(name => readFileSync(dir + name, 'utf8')).join('\n');
  assert.match(code, /\/api\/events/);
  assert.doesNotMatch(code, /Grpc-Metadata-macaroon|roux-vault-v1|roux\/browser/);
});
