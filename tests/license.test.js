/* Teste de integração: app (js/license.js) ⇄ servidor (servidor_licencas/worker.js), tudo em memória.
   Rodar: node tests/license.test.js */
const assert = require('assert'); const path = require('path');
(async () => {
  const W = await import(path.join(__dirname, '../../servidor_licencas/worker.js'));
  const { webcrypto } = require('crypto');
  // chaves de teste
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const priv = await webcrypto.subtle.exportKey('jwk', kp.privateKey), pub = await webcrypto.subtle.exportKey('jwk', kp.publicKey);
  // KV falso
  const kvData = new Map();
  const LICENSES = { get: async (k) => { const v = kvData.get(k); return v && (!v.exp || v.exp > Date.now()) ? v.val : null; }, put: async (k, val, o) => { kvData.set(k, { val, exp: o && o.expirationTtl ? Date.now() + o.expirationTtl * 1000 : 0 }); } };
  const mails = [];
  const env = { LICENSES, PRIVATE_JWK: JSON.stringify(priv), HOTMART_HOTTOK: 'seg-hottok', ADMIN_TOKEN: 'adm', ALLOWED_ORIGINS: 'https://site.test', EMAIL_PROVIDER: 'brevo', EMAIL_API_KEY: 'x', EMAIL_FROM: 'a@b.c', APP_URL: 'https://site.test/', HOTMART_PRODUCT_ID: '999' };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.brevo.com')) { mails.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); }
    return W.handle(new Request(url, init), env);
  };
  const call = (p, body, headers, method) => W.handle(new Request('https://api.test' + p, { method: method || 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://site.test', ...(headers || {}) }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }), env).then(async (r) => ({ status: r.status, h: r.headers, j: await r.json() }));
  const hook = (event, tx, email, pid) => call('/webhook/hotmart', { event, data: { product: { id: pid || 999 }, buyer: { email, name: 'Maria Souza' }, purchase: { transaction: tx } } }, { 'X-HOTMART-HOTTOK': 'seg-hottok' });
  let n = 0; const ok = (m) => console.log('  ok', ++n, m);

  // ---- servidor: webhook
  assert.strictEqual((await call('/webhook/hotmart', { event: 'PURCHASE_APPROVED' }, { 'X-HOTMART-HOTTOK': 'errado' })).status, 401); ok('hottok errado é recusado');
  assert.strictEqual((await hook('PURCHASE_APPROVED', 'HP1', 'x@y.com', 123)).j.ignored, 'product'); ok('produto de outro item é ignorado');
  const a = await hook('PURCHASE_APPROVED', 'HP1', 'Maria@Exemplo.com'); assert(a.j.created); ok('compra aprovada cria licença');
  assert((await hook('PURCHASE_APPROVED', 'HP1', 'maria@exemplo.com')).j.duplicate); ok('webhook repetido não duplica');
  assert.strictEqual(mails.length, 1); assert.strictEqual(mails[0].to[0].email, 'maria@exemplo.com');
  const key = (mails[0].htmlContent.match(/RP-[A-Z2-9]{4}(-[A-Z2-9]{4}){3}/) || [])[0]; assert(key); ok('e-mail enviado com a chave ' + key);
  const lic = JSON.parse(kvData.get('lic:' + key).val); const days = Math.round((lic.expiresAt - lic.issuedAt) / 86400000); assert.strictEqual(days, 365); ok('validade = 365 dias');

  // ---- cliente (aparelho 1: computador)
  function loadClient(ua, touch, storage) {
    const ls = storage || new Map();
    globalThis.localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua, maxTouchPoints: touch || 0 }, configurable: true });
    globalThis.RP_CONFIG = { apiBase: 'https://api.test', publicKey: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } };
    delete globalThis.DL; const f = require.resolve('../js/license.js'); delete require.cache[f]; require(f);
    return { L: globalThis.DL.license, ls };
  }
  const DESK = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537', PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/120 Mobile Safari/537', PHONE2 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604';
  let c1 = loadClient(DESK);
  assert.strictEqual(c1.L.device().type, 'desktop'); assert.strictEqual((await c1.L.status()).reason, 'no-license'); ok('sem chave: pede ativação');
  assert.strictEqual((await c1.L.activate('RP-AAAA-BBBB-CCCC-DDDD')).error, 'invalid_key'); ok('chave inexistente é recusada');
  const bad = await c1.L.activate('abc'); assert.strictEqual(bad.error, 'bad_key'); ok('chave mal formada é recusada no app');
  const r1 = await c1.L.activate(key.toLowerCase().replace(/-/g, ' ')); assert(r1.ok, JSON.stringify(r1)); ok('ativa no computador (chave digitada em minúsculas/espaços)');
  let s = await c1.L.status(); assert.strictEqual(s.state, 'ok'); assert(s.daysLeft >= 364 && s.daysLeft <= 365); ok('status ok, dias restantes ' + s.daysLeft);
  assert.strictEqual((await c1.L.guard()).allowed, true); ok('guard libera');

  // 2º computador é bloqueado, troca consome crédito
  const c1b = loadClient(DESK + ' Edg/120');
  const t = await c1b.L.activate(key); assert.strictEqual(t.error, 'slot_taken'); assert.strictEqual(t.swapsLeft, 3); ok('2º computador: slot_taken (sem conceder acesso)');
  assert.strictEqual((await c1b.L.status()).state, 'blocked'); ok('2º computador continua bloqueado');

  // celular
  const c2 = loadClient(PHONE); assert.strictEqual(c2.L.device().type, 'mobile');
  assert((await c2.L.activate(key)).ok); assert.strictEqual((await c2.L.status()).state, 'ok'); ok('celular ativa no 2º slot');
  const c3 = loadClient(PHONE2); assert.strictEqual((await c3.L.activate(key)).error, 'slot_taken'); ok('2º celular é bloqueado');

  // trocar celular (3 trocas) e o antigo perde acesso
  assert((await c3.L.activate(key, true)).ok); ok('troca de celular com replace');
  const c2again = { L: c2.L }; // o celular antigo revalida
  loadClient(PHONE, 0, c2.ls); // recarrega com o storage do celular 1
  let L2 = globalThis.DL.license; const rv = await L2.refresh(); assert.strictEqual(rv.error, 'device_not_registered'); assert.strictEqual((await L2.status()).state, 'blocked'); ok('celular antigo perde acesso após a troca');
  // esgota trocas
  for (let i = 0; i < 2; i++) { const cx = loadClient(PHONE + i); assert((await cx.L.activate(key, true)).ok); }
  const cz = loadClient(PHONE + 'z'); assert.strictEqual((await cz.L.activate(key, true)).error, 'swap_limit'); ok('limite de 3 trocas é respeitado');

  // admin reseta
  assert((await call('/admin/reset-devices', { key }, { Authorization: 'Bearer adm' })).j.ok);
  assert.strictEqual((await call('/admin/find?q=' + key, null, { Authorization: 'Bearer adm' }, 'GET')).j.licenses.length, 1);
  assert.strictEqual((await call('/admin/find?q=x', null, { Authorization: 'Bearer nope' }, 'GET')).status, 401); ok('admin exige token');
  const cd = loadClient(DESK, 0, c1.ls); assert((await cd.L.activate(key)).ok); assert.strictEqual((await cd.L.status()).state, 'ok'); ok('depois do reset do admin, o computador ativa de novo');

  // assinatura forjada
  const forged = loadClient(DESK, 0); const tok = JSON.parse(c1.ls.get('rp_license')).token; const [body, sig] = tok.split('.');
  const p = JSON.parse(Buffer.from(body, 'base64url')); p.le += 1e10; const fakeBody = Buffer.from(JSON.stringify(p)).toString('base64url');
  const ls = new Map(c1.ls); ls.set('rp_license', JSON.stringify({ key, token: fakeBody + '.' + sig })); loadClient(DESK, 0, ls);
  assert.strictEqual((await globalThis.DL.license.status()).reason, 'invalid'); ok('token adulterado é rejeitado');

  // token de outro aparelho copiado
  const ls2 = new Map(); ls2.set('rp_license', c1.ls.get('rp_license')); const cc = loadClient(DESK, 0, ls2);
  assert.strictEqual((await cc.L.status()).reason, 'wrong-device'); ok('copiar o token para outro aparelho não funciona');

  // recuperar chave
  assert.strictEqual((await call('/claim', { email: 'maria@exemplo.com', transaction: 'hp1' })).j.key, key); ok('claim (e-mail + código) devolve a chave');
  assert.strictEqual((await call('/claim', { email: 'outro@x.com', transaction: 'HP1' })).status, 404); ok('claim com e-mail errado falha');
  mails.length = 0; await call('/resend', { email: 'maria@exemplo.com' }); assert.strictEqual(mails.length, 1); ok('reenvio por e-mail');

  // expiração (relógio do servidor avançado) e relógio do cliente
  const realNow = Date.now; Date.now = () => realNow() + 366 * 86400000;
  const ce = loadClient(DESK, 0, c1.ls); assert.strictEqual((await ce.L.status()).reason, 'expired'); ok('após 1 ano: licença expirada');
  Date.now = realNow;
  Date.now = () => realNow() + 20 * 86400000; // token de 14 dias vence; revalida online com sucesso
  const cr = loadClient(DESK, 0, c1.ls); assert.strictEqual((await cr.L.status()).state, 'ok'); ok('token vencido revalida sozinho quando online');
  Date.now = realNow;
  { const fb = globalThis.fetch; globalThis.fetch = async () => { throw new Error('offline'); }; Date.now = () => realNow() - 3 * 86400000; const ck = loadClient(DESK, 0, c1.ls); const sk = await ck.L.status(); assert.strictEqual(sk.reason, 'clock'); ok('relógio voltado (sem rede) é detectado'); Date.now = realNow; globalThis.fetch = fb; }

  // offline: token vencido sem rede
  const f0 = globalThis.fetch; globalThis.fetch = async () => { throw new Error('offline'); };
  Date.now = () => realNow() + 40 * 86400000; const co = loadClient(DESK, 0, c1.ls); assert.strictEqual((await co.L.status()).reason, 'offline'); ok('sem rede e token vencido: bloqueia (offline)');
  Date.now = () => realNow() + 30 * 86400000; const co2 = loadClient(DESK, 0, c1.ls); assert.strictEqual((await co2.L.status()).state, 'ok'); ok('sem rede dentro de 14 dias: continua funcionando'); Date.now = realNow;
  globalThis.fetch = f0;

  // reembolso
  assert((await hook('PURCHASE_REFUNDED', 'HP1', 'maria@exemplo.com')).j.revoked); ok('reembolso revoga a licença');
  const cf = loadClient(DESK, 0, c1.ls); const rr = await cf.L.refresh(); assert.strictEqual(rr.error, 'revoked'); const sf = await cf.L.status(); assert.strictEqual(sf.reason, 'refunded'); ok('app mostra bloqueio por reembolso');
  const cb = loadClient(DESK + ' Edg/120', 0, c1b.ls); assert.strictEqual((await cb.L.activate(key)).error, 'revoked'); ok('chave revogada não ativa em aparelho novo');
  await call('/admin/restore', { key }, { Authorization: 'Bearer adm' }); const cf2 = loadClient(DESK, 0, c1.ls); assert.strictEqual((await cf2.L.refresh()).ok, true); assert.strictEqual((await cf2.L.status()).state, 'ok'); ok('restaurar libera de novo');

  // desativar libera o slot
  await cf2.L.deactivate(); assert.strictEqual((await cf2.L.status()).reason, 'no-license');
  const cb2 = loadClient(DESK + ' Edg/120', 0, c1b.ls); assert((await cb2.L.activate(key)).ok); assert.strictEqual((await cb2.L.status()).state, 'ok'); ok('desativar libera o slot para outro computador');

  // CORS
  const pre = await W.handle(new Request('https://api.test/activate', { method: 'OPTIONS', headers: { Origin: 'https://site.test' } }), env); assert.strictEqual(pre.headers.get('Access-Control-Allow-Origin'), 'https://site.test');
  const pre2 = await W.handle(new Request('https://api.test/activate', { method: 'OPTIONS', headers: { Origin: 'https://evil.test' } }), env); assert.strictEqual(pre2.headers.get('Access-Control-Allow-Origin'), null); ok('CORS só libera a origem do seu site');

  globalThis.fetch = realFetch;
  console.log('\n' + n + ' verificações passaram.');
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
