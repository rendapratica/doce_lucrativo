/* license.js — licença do Renda Prática: chave por compra (Hotmart), 1 ano, 1 computador + 1 celular.
   - O servidor (servidor_licencas/) assina um token (ECDSA P-256). Aqui só existe a chave PÚBLICA.
   - O app confere a assinatura, o aparelho, a validade e, com internet, revalida a cada 24 h.
   - Sem internet funciona por até 14 dias (definido no token pelo servidor).
   - Mesmo com a licença vencida/bloqueada, o cliente pode baixar o backup dos próprios dados.
   Obs.: bloqueio no navegador é uma barreira de uso, não segurança absoluta; o limite de aparelhos
   e o bloqueio por reembolso são decididos no servidor. */
(function (global) {
  'use strict';
  const DL = (global.DL = global.DL || {});
  const CFG = Object.assign({ apiBase: '', publicKey: null, buyUrl: '', renewUrl: '', supportUrl: '', supportLabel: 'Falar com o suporte', checkEveryHours: 24, warnDays: 30 }, global.RP_CONFIG || {});
  const K = { dev: 'rp_device', lic: 'rp_license', seen: 'rp_seen', denied: 'rp_denied', info: 'rp_info' };
  const DAY = 86400000;
  const SPECIAL = { offline: 1, clock: 1, 'not-configured': 1, insecure: 1 };
  const DENY = ['refunded', 'canceled', 'chargeback', 'revoked', 'expired', 'device_not_registered', 'invalid_key'];

  /* ---------- armazenamento (localStorage com reserva em memória) ---------- */
  const mem = {};
  const store = {
    get(k) { try { const v = global.localStorage.getItem(k); if (v != null) return v; } catch (e) { /* sem storage */ } return k in mem ? mem[k] : null; },
    set(k, v) { mem[k] = String(v); try { global.localStorage.setItem(k, String(v)); } catch (e) { /* ignorar */ } },
    del(k) { delete mem[k]; try { global.localStorage.removeItem(k); } catch (e) { /* ignorar */ } },
    json(k) { try { return JSON.parse(store.get(k) || 'null'); } catch (e) { return null; } },
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (ms) => new Date(ms).toLocaleDateString('pt-BR');

  /* ---------- aparelho ---------- */
  function device() {
    let id = store.get(K.dev);
    if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
      const a = new Uint8Array(16); global.crypto.getRandomValues(a);
      id = Array.from(a, (x) => x.toString(16).padStart(2, '0')).join(''); store.set(K.dev, id);
    }
    const nav = global.navigator || {}, ua = nav.userAgent || '';
    const touchMac = /Macintosh/.test(ua) && nav.maxTouchPoints > 1; // iPad em modo desktop
    const mobile = /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua) || touchMac;
    const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) || touchMac ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux|CrOS/.test(ua) ? 'Linux' : '';
    const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
    return { id, type: mobile ? 'mobile' : 'desktop', name: [os, br].filter(Boolean).join(' · ') || (mobile ? 'Celular' : 'Computador') };
  }
  const typeLabel = (t) => (t === 'mobile' ? 'celular' : 'computador');

  /* ---------- assinatura ---------- */
  const b64uBytes = (s) => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = global.atob(s); return Uint8Array.from(bin, (c) => c.charCodeAt(0)); };
  let pubPromise = null;
  const pubKey = () => pubPromise || (pubPromise = global.crypto.subtle.importKey('jwk', CFG.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']));
  async function verify(token) {
    try {
      const parts = String(token || '').split('.'); if (parts.length !== 2) return null;
      const ok = await global.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await pubKey(), b64uBytes(parts[1]), new TextEncoder().encode(parts[0]));
      return ok ? JSON.parse(new TextDecoder().decode(b64uBytes(parts[0]))) : null;
    } catch (e) { return null; }
  }

  /* ---------- servidor ---------- */
  async function api(path, body) {
    try {
      const r = await global.fetch(CFG.apiBase.replace(/\/$/, '') + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      let j = null; try { j = await r.json(); } catch (e) { /* sem corpo */ }
      return j && typeof j === 'object' ? j : { ok: false, error: 'network' };
    } catch (e) { return { ok: false, error: 'network' }; }
  }
  const MSG = {
    network: 'Não foi possível falar com o servidor de licenças. Verifique sua internet e tente de novo.',
    rate_limited: 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.',
    bad_signature: 'A resposta do servidor não confere com a chave pública do app. Confira o js/config.js.',
    swap_limit: 'O limite de trocas de aparelho desta licença foi atingido. Fale com o suporte.',
  };
  const errText = (r) => MSG[r.error] || r.message || 'Não foi possível concluir. Tente novamente.';

  const configured = () => !!(CFG.apiBase && CFG.publicKey && CFG.publicKey.x);
  const isLocal = () => !!(global.location && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(global.location.hostname));
  const readLic = () => store.json(K.lic);

  async function saveToken(key, r) {
    const p = await verify(r.token);
    if (!p || p.k !== key) return false;
    store.set(K.lic, JSON.stringify({ key, token: r.token })); store.del(K.denied);
    store.set(K.seen, Date.now()); if (r.license) store.set(K.info, JSON.stringify(r.license));
    return true;
  }

  const normKey = (raw) => { let c = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c.length === 16) c = 'RP' + c; return c.length === 18 && c.startsWith('RP') ? 'RP-' + c.slice(2).match(/.{4}/g).join('-') : ''; };

  async function activate(rawKey, replace) {
    const key = normKey(rawKey);
    if (!key) return { ok: false, error: 'bad_key', message: 'A chave parece incompleta. Ela tem o formato RP-XXXX-XXXX-XXXX-XXXX.' };
    const d = device();
    const r = await api('/activate', { key, deviceId: d.id, deviceType: d.type, deviceName: d.name, replace: !!replace });
    if (r.ok && !(await saveToken(key, r))) return { ok: false, error: 'bad_signature' };
    return r;
  }

  async function refresh() {
    const lic = readLic(); if (!lic) return { ok: false, error: 'no-license' };
    const d = device();
    const r = await api('/validate', { key: lic.key, deviceId: d.id, deviceType: d.type, deviceName: d.name });
    if (r.ok) return (await saveToken(lic.key, r)) ? { ok: true } : { ok: false, error: 'bad_signature' };
    if (DENY.indexOf(r.error) >= 0) store.set(K.denied, JSON.stringify({ reason: r.error === 'revoked' ? r.reason || 'revoked' : r.error, at: Date.now(), expiresAt: r.expiresAt || null }));
    return r;
  }

  async function deactivate() {
    const lic = readLic(), d = device();
    if (lic) await api('/deactivate', { key: lic.key, deviceId: d.id, deviceType: d.type, deviceName: d.name });
    [K.lic, K.denied, K.info, K.seen].forEach(store.del);
    return { ok: true };
  }

  /* ---------- estado ---------- */
  const blocked = (reason, extra) => Object.assign({ state: 'blocked', reason }, extra || {});
  async function status() {
    if (!configured()) return isLocal() ? { state: 'dev' } : blocked('not-configured');
    if (!global.crypto || !global.crypto.subtle) return blocked('insecure');
    const lic = readLic(); if (!lic) return blocked('no-license');
    const d = device(), now = Date.now();
    let p = await verify(lic.token);
    if (!p || p.k !== lic.key) return blocked('invalid');
    if (p.d !== d.id) return blocked('wrong-device');
    const denied = store.json(K.denied);
    if (denied) return blocked(denied.reason, { expiresAt: denied.expiresAt || p.le, key: lic.key });
    if (now > p.le) return blocked('expired', { expiresAt: p.le, key: lic.key });
    const seen = Number(store.get(K.seen)) || 0;
    const clockBack = now + 12 * 3600e3 < seen || now + 3600e3 < p.iat;
    if (clockBack || now > p.exp) {
      const r = await refresh();
      if (r.ok) { p = await verify(readLic().token); if (now + 3600e3 < p.iat) return blocked('clock', { key: lic.key }); }
      else if (DENY.indexOf(r.error) >= 0) return status();
      else return blocked(clockBack ? 'clock' : 'offline', { key: lic.key, since: p.iat });
    }
    store.set(K.seen, Math.max(seen, now));
    return { state: 'ok', key: lic.key, payload: p, device: d, daysLeft: Math.ceil((p.le - now) / DAY), stale: now - p.iat > CFG.checkEveryHours * 3600e3 };
  }

  const maskKey = (k) => (k ? k.slice(0, 7) + '••••-••••-' + k.slice(-4) : '');

  /* ---------- telas ---------- */
  const SUPPORT = () => (CFG.supportUrl ? '<p class="small" style="margin-top:14px"><a href="' + esc(CFG.supportUrl) + '" target="_blank" rel="noopener">' + esc(CFG.supportLabel) + '</a></p>' : '');
  const BACKUP_BTN = '<div class="lock-sep"></div><p class="small muted">Seus dados continuam sendo seus e ficam guardados neste aparelho.</p><button class="btn" type="button" id="lk-backup">Baixar backup dos meus dados</button>';
  const RETRY_BTN = '<button class="btn primary" type="button" id="lk-retry">Verificar novamente</button>';
  const frame = (inner) => '<div class="lock"><div class="lock-card"><img class="lock-logo" src="img/brand/logo-completo.jpg" alt="Renda Prática — Soluções digitais para o seu sucesso">' + inner + '</div></div>';

  function activationForm(note) {
    const d = device();
    return '<h2>Ative o seu acesso</h2>' +
      (note ? '<div class="alert warn" style="text-align:left">' + esc(note) + '</div>' : '') +
      '<p class="muted">Digite a chave que enviamos para o e-mail da sua compra (confira também o spam).</p>' +
      '<div class="field"><label for="lk-key" class="sr-only">Chave de ativação</label><input id="lk-key" class="key-input" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="23" placeholder="RP-XXXX-XXXX-XXXX-XXXX"></div>' +
      '<div id="lk-msg" role="alert"></div>' +
      '<button class="btn gold block" type="button" id="lk-go">Ativar neste aparelho</button>' +
      '<p class="small muted" style="margin-top:10px">Este aparelho será registrado como <b>' + typeLabel(d.type) + '</b> (' + esc(d.name) + '). Cada chave vale para 1 computador e 1 celular.</p>' +
      '<details class="lock-more"><summary>Não recebi minha chave</summary><p class="small muted">Informe o e-mail da compra e o código da transação (começa com <b>HP</b>, está no recibo da Hotmart).</p>' +
      '<div class="field"><label for="cl-email">E-mail da compra</label><input id="cl-email" type="email" autocomplete="email"></div>' +
      '<div class="field"><label for="cl-tx">Código da compra</label><input id="cl-tx" type="text" autocapitalize="characters" placeholder="HP1234567890"></div>' +
      '<button class="btn" type="button" id="cl-go">Recuperar minha chave</button><div id="cl-msg" role="alert"></div></details>' +
      (CFG.buyUrl ? '<p class="small" style="margin-top:14px">Ainda não tem a chave? <a href="' + esc(CFG.buyUrl) + '" target="_blank" rel="noopener">Conheça o sistema</a></p>' : '') + SUPPORT();
  }

  function lockHtml(s) {
    const r = s.reason, exp = s.expiresAt ? fmtDate(s.expiresAt) : '';
    if (r === 'no-license' || r === 'invalid' || r === 'wrong-device' || r === 'invalid_key') return frame(activationForm(r === 'wrong-device' ? 'Esta licença está ativada em outro navegador/aparelho. Ative novamente aqui.' : r === 'invalid_key' ? 'Esta chave não é mais válida. Digite uma chave válida.' : ''));
    if (r === 'device_not_registered') return frame(activationForm('Este aparelho foi substituído por outro nesta licença. Você pode ativá-lo de novo (usa uma troca).'));
    if (r === 'expired') return frame('<h2>Sua licença expirou' + (exp ? ' em ' + exp : '') + '</h2><p class="muted">Renove para voltar a usar o sistema. Seus dados continuam guardados e voltam assim que o acesso for renovado.</p>' +
      (CFG.renewUrl ? '<a class="btn gold block" href="' + esc(CFG.renewUrl) + '" target="_blank" rel="noopener">Renovar minha licença</a>' : '') + '<p class="small muted" style="margin-top:12px">Já renovou ou tem outra chave?</p>' + activationForm('').replace('<h2>Ative o seu acesso</h2>', '') + BACKUP_BTN);
    if (!SPECIAL[r]) { // refunded | canceled | chargeback | revoked | motivo definido pelo vendedor
      const t = { refunded: 'A compra foi reembolsada, por isso o acesso foi encerrado.', canceled: 'A compra foi cancelada, por isso o acesso foi encerrado.', chargeback: 'O acesso foi suspenso por contestação da compra.' }[r] || 'O acesso a esta licença foi encerrado.';
      return frame('<h2>Acesso encerrado</h2><p class="muted">' + esc(t) + '</p>' + RETRY_BTN + SUPPORT() + BACKUP_BTN);
    }
    if (r === 'offline') return frame('<h2>Precisamos confirmar sua licença</h2><p class="muted">Faz alguns dias que o app não consegue falar com o servidor. Conecte-se à internet e toque em verificar.</p><div id="lk-msg" role="alert"></div>' + RETRY_BTN + SUPPORT() + BACKUP_BTN);
    if (r === 'clock') return frame('<h2>Data e hora incorretas</h2><p class="muted">A data deste aparelho parece estar errada. Ajuste para o horário automático e toque em verificar.</p><div id="lk-msg" role="alert"></div>' + RETRY_BTN + SUPPORT());
    if (r === 'insecure') return frame('<h2>Abra pelo endereço seguro</h2><p class="muted">O sistema precisa ser aberto em um endereço que comece com <b>https://</b>.</p>');
    return frame('<h2>Licenciamento não configurado</h2><p class="muted">Este site ainda não foi ligado ao servidor de licenças. Se você é o vendedor, preencha <code>js/config.js</code> (apiBase e publicKey) conforme o <b>GUIA_HOTMART.md</b>.</p>');
  }

  function mountLock(root, s) {
    const $ = (sel) => root.querySelector(sel), ui = () => DL.ui;
    const msg = (el, text, tone) => { if (el) el.innerHTML = text ? '<div class="alert ' + (tone || 'bad') + '" style="text-align:left;margin-top:10px">' + esc(text) + '</div>' : ''; };
    const key = $('#lk-key');
    const fmt = (raw) => { const c = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!c.startsWith('RP')) return c.slice(0, 16); const g = c.slice(2, 18).match(/.{1,4}/g) || []; return 'RP' + (g.length ? '-' + g.join('-') : ''); };
    if (key) key.addEventListener('input', () => { key.value = fmt(key.value); });
    const go = $('#lk-go');
    if (go) go.addEventListener('click', async () => {
      go.disabled = true; msg($('#lk-msg'), '');
      let r = await activate(key.value, false);
      if (!r.ok && r.error === 'slot_taken') {
        const okc = await ui().confirm({ title: 'Trocar de aparelho?', danger: false, confirmText: 'Sim, trocar', message: 'Esta licença já está ativa em outro ' + typeLabel(r.type) + (r.current && r.current.name ? ' (' + r.current.name + ')' : '') + '. Se continuar, ele perde o acesso e você usa 1 troca (restam ' + r.swapsLeft + ').' });
        if (okc) r = await activate(key.value, true); else { go.disabled = false; return; }
      }
      if (r.ok) { global.location.reload(); return; }
      msg($('#lk-msg'), r.error === 'bad_key' ? r.message : errText(r)); go.disabled = false;
    });
    const cl = $('#cl-go');
    if (cl) cl.addEventListener('click', async () => {
      cl.disabled = true; msg($('#cl-msg'), '');
      const r = await api('/claim', { email: $('#cl-email').value, transaction: $('#cl-tx').value });
      cl.disabled = false;
      if (r.ok && r.key) { key.value = r.key; msg($('#cl-msg'), 'Chave encontrada e preenchida acima. Toque em “Ativar neste aparelho”.', 'ok'); } else msg($('#cl-msg'), errText(r));
    });
    const retry = $('#lk-retry');
    if (retry) retry.addEventListener('click', async () => {
      retry.disabled = true; const r = await refresh();
      if (r.ok) { global.location.reload(); return; }
      if (DENY.indexOf(r.error) >= 0 || r.error === 'no-license') { global.location.reload(); return; }
      msg($('#lk-msg'), errText(r)); retry.disabled = false;
    });
    const bk = $('#lk-backup');
    if (bk) bk.addEventListener('click', async () => {
      try { await DL.db.open(); const b = await DL.backup.build(); ui().download('renda-pratica-backup-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.json', JSON.stringify(b, null, 2), 'application/json;charset=utf-8'); ui().toast('Backup gerado.', 'ok'); } catch (e) { ui().handleError(e); }
    });
  }

  function noticeHtml(s) {
    if (s.daysLeft > CFG.warnDays) return '';
    return '<div class="demo-banner"><span>Sua licença ' + (s.daysLeft <= 0 ? 'vence hoje' : 'vence em <strong>' + s.daysLeft + (s.daysLeft === 1 ? ' dia' : ' dias') + '</strong> (' + fmtDate(s.payload.le) + ')') + '. Renove para não perder o acesso.</span>' + (CFG.renewUrl ? '<a class="btn sm gold" href="' + esc(CFG.renewUrl) + '" target="_blank" rel="noopener">Renovar</a>' : '') + '</div>';
  }

  async function guard() {
    const s = await status();
    if (s.state === 'dev') return { allowed: true, notice: '' };
    if (s.state === 'ok') { if (s.stale) refresh(); return { allowed: true, notice: noticeHtml(s) }; }
    return { allowed: false, html: lockHtml(s), mount: (root) => mountLock(root, s) };
  }

  /* Cartão "Sua licença" (página Backup e ajustes) */
  async function renderInfo(el) {
    const s = await status();
    if (s.state === 'dev') { el.innerHTML = '<p class="muted">Modo de desenvolvimento (localhost): a licença não é exigida aqui.</p>'; return; }
    if (s.state !== 'ok') { el.innerHTML = '<p class="muted">Licença inativa.</p>'; return; }
    const info = store.json(K.info) || {}, dv = info.devices || {};
    const row = (t) => '<li>' + (t === 'desktop' ? 'Computador' : 'Celular') + ': ' + (dv[t] ? '<b>' + esc(dv[t].name) + '</b> <span class="muted small">desde ' + fmtDate(dv[t].at) + '</span>' : '<span class="muted">livre</span>') + (s.device.type === t ? ' <span class="pill ok">este aparelho</span>' : '') + '</li>';
    el.innerHTML = '<p><span class="pill ok">Ativa</span> até <b>' + fmtDate(s.payload.le) + '</b> (' + s.daysLeft + ' dias)</p>' +
      '<p class="small muted">Chave: <code>' + esc(maskKey(s.key)) + '</code></p><ul class="lic-list">' + row('desktop') + row('mobile') + '</ul>' +
      '<p class="hint">A chave vale para 1 computador e 1 celular' + (info.swapsLeft != null ? '. Trocas de aparelho restantes: ' + info.swapsLeft : '') + '.</p>' +
      '<div class="row"><button class="btn sm" type="button" id="lic-check">Verificar agora</button><button class="btn sm danger" type="button" id="lic-off">Desativar neste aparelho</button></div><div id="lic-msg"></div>';
    el.querySelector('#lic-check').addEventListener('click', async (e) => { e.target.disabled = true; const r = await refresh(); if (r.ok) { DL.ui.toast('Licença confirmada.', 'ok'); renderInfo(el); } else { DL.ui.toast(errText(r), 'err'); e.target.disabled = false; if (DENY.indexOf(r.error) >= 0) global.location.reload(); } });
    el.querySelector('#lic-off').addEventListener('click', async () => {
      const ok = await DL.ui.confirm({ title: 'Desativar neste aparelho?', danger: false, confirmText: 'Desativar', message: 'O espaço fica livre para ativar em outro ' + typeLabel(s.device.type) + '. Seus dados continuam salvos aqui; para voltar a usar este aparelho, será preciso ativar a chave de novo.' });
      if (ok) { await deactivate(); global.location.reload(); }
    });
  }

  DL.license = { guard, status, activate, refresh, deactivate, device, renderInfo, config: CFG, normKey };
})(typeof window !== 'undefined' ? window : globalThis);
