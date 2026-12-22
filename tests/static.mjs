import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

function standaloneCode(html) {
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
  assert.ok(script && style, 'The download must contain the module and styles');
  const markup = html.replace(script, '').replace(style, '');
  assert.doesNotMatch(markup, /<script[^>]+src=|rel="(?:stylesheet|modulepreload)"|unsafe-inline/);
  assert.match(markup, /href="data:image\/svg\+xml;base64,/);
  for (const [directive, text] of [['script-src', script], ['style-src', style]]) {
    const hash = createHash('sha256').update(text).digest('base64');
    assert.ok(markup.includes(directive + " 'sha256-" + hash + "'"), directive);
  }
  assert.match(style, /data:font\/woff2;base64,/);
  assert.doesNotMatch(style, /url\((?!["']?data:)/);
  assert.doesNotMatch(script, /\bimport\s*\(|\.\/assets\//);
  const payload = script.match(/data:application\/wasm;base64,([a-zA-Z0-9+/=]+)/)?.[1];
  assert.ok(payload && WebAssembly.validate(Buffer.from(payload, 'base64')), 'Embedded Iroh module');
  return script;
}

for (const mode of ['pages', 'browser']) {
  test(mode + ' is a static app with locally served browser dependencies', () => {
    const dir = 'dist/' + mode + '/';
    const html = readFileSync(dir + 'index.html', 'utf8');
    assert.match(html, /Content-Security-Policy/);
    let code;
    if (mode === 'browser') {
      code = standaloneCode(html);
    } else {
      const base = '/roux-web/';
      for (const [, href] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
        assert.ok(href.startsWith(base), href);
        assert.ok(existsSync(dir + href.slice(base.length)), href);
      }
      const names = readdirSync(dir + 'assets');
      assert.ok(names.some(name => name.endsWith('.wasm')));
      code = names.filter(name => name.endsWith('.js'))
        .map(name => readFileSync(dir + 'assets/' + name, 'utf8')).join('\n');
    }
    assert.doesNotMatch(code, /\/api\/events|['"`]\/api\/['"`]|ROUX_CONFIG|node:fs|node:net/);
    assert.ok(!code.includes('Prepare channel') && !code.includes('Mine 1 block'), 'Local regtest controls leaked into static build');
    assert.match(code, /Grpc-Metadata-macaroon/);
    assert.match(code, /roux-vault-v1/);
    assert.ok(code.includes('providerSettlement'), 'The browser SDK reads settlement reports');
    assert.ok(code.includes('lightningSettlement'), 'The browser app shows Lightning progress');
    for (const control of ['Saved providers', 'Test connection', 'Restore default']) {
      assert.ok(code.includes(control), 'Missing provider control ' + control);
    }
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
