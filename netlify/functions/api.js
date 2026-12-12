// AI 代理 + 邮箱验证码登录
const crypto = require('crypto');

const UPSTREAM = process.env.UPSTREAM || 'https://api.deepseek.com/v1';
const API_KEY = process.env.API_KEY || '';
const APP_TOKEN = process.env.APP_TOKEN || '';
const BREVO_KEY = process.env.BREVO_API_KEY || '';
const MAIL_FROM = process.env.MAIL_FROM || '';
const AUTH_SECRET = process.env.AUTH_SECRET || 'dev-secret';
const ES_SERVICE = process.env.EMAILJS_SERVICE || '';
const ES_TEMPLATE = process.env.EMAILJS_TEMPLATE || '';
const ES_PUBLIC = process.env.EMAILJS_PUBLIC || '';
const ES_PRIVATE = process.env.EMAILJS_PRIVATE || '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-app-token',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

const json = (code, obj) => ({
  statusCode: code,
  headers: { ...cors, 'content-type': 'application/json' },
  body: JSON.stringify(obj),
});

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const sign = (s) => crypto.createHmac('sha256', AUTH_SECRET).update(String(s)).digest('hex');

let memStore = new Map();
async function store() {
  try {
    const { getStore } = await import('@netlify/blobs');
    return getStore('mt-auth');
  } catch (e) {
    return {
      get: async (k) => memStore.get(k) || null,
      set: async (k, v) => { memStore.set(k, v); },
    };
  }
}

async function sendViaEmailJS(to, code) {
  const body = {
    service_id: ES_SERVICE,
    template_id: ES_TEMPLATE,
    user_id: ES_PUBLIC,
    accessToken: ES_PRIVATE,
    template_params: {
      to_email: to,
      to_name: to.split('@')[0],
      code: code,
      app: 'MT聊天助手',
    },
  };
  const r = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { ok: r.ok, status: r.status, text: await r.text() };
}

async function sendMail(to, code) {
  if (ES_SERVICE && ES_TEMPLATE && ES_PUBLIC) return sendViaEmailJS(to, code);
  const body = {
    sender: { email: MAIL_FROM, name: 'MT聊天助手' },
    to: [{ email: to }],
    subject: 'MT聊天助手 登录验证码',
    htmlContent:
      '<div style="font:16px/1.7 system-ui,-apple-system,sans-serif;padding:18px;color:#1b2340">' +
      '<p>你的登录验证码：</p>' +
      '<p style="font-size:28px;font-weight:700;letter-spacing:6px;color:#4f8bff">' + code + '</p>' +
      '<p style="color:#6b7794">5 分钟内有效，请勿转发给他人。</p></div>',
  };
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_KEY, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { ok: r.ok, status: r.status, text: await r.text() };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: cors, body: '' };

  const q = event.queryStringParameters || {};
  const token = q.token || event.headers['x-app-token'] || '';
  const ip = (event.headers['x-nf-client-connection-ip'] || event.headers['client-ip'] || '').split(',')[0].trim();

  /* ---------- 健康检查 ---------- */
  if ('ping' in q) {
    return {
      statusCode: 200,
      headers: cors,
      body:
        (token === APP_TOKEN ? 'ok' : 'unauthorized') +
        ' | APP_TOKEN=' + (APP_TOKEN ? 'SET' : 'MISSING') +
        ' | UPSTREAM=' + UPSTREAM +
        ' | API_KEY=' + (API_KEY ? 'SET' : 'MISSING') +
        ' | MAIL=' + ((ES_SERVICE && ES_TEMPLATE && ES_PUBLIC) ? 'EMAILJS' : (BREVO_KEY && MAIL_FROM ? 'BREVO' : 'MISSING')),
    };
  }

  /* ---------- 配置下发 ---------- */
  if ('config' in q) {
    return json(200, {
      version: '5.2.9',
      defaultModel: 'deepseek-v4-pro',
      temperature: 0.7,
      sysPrompt: '你是MT聊天助手，一个专业的中文AI助手。始终使用简体中文回复。',
      models: [
        { id: 'deepseek-v4-pro', name: 'DeepSeek-4Pro', desc: '文字' },
        { id: 'deepseek-flash', name: 'DeepSeek-flash', desc: '文字+图片' },
      ],
      announcement: '',
    });
  }

  /* ---------- 发送邮箱验证码 ---------- */
  if ('send' in q) {
    const mail = String(q.mail || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return json(400, { ok: false, error: '邮箱格式不正确' });
    const hasES = !!(ES_SERVICE && ES_TEMPLATE && ES_PUBLIC);
    const hasBrevo = !!(BREVO_KEY && MAIL_FROM);
    if (!hasES && !hasBrevo) return json(503, { ok: false, error: '暂未开通邮件发送，请向管理员索取登录码' });

    const st = await store();
    const rlKey = 'rl:' + (ip || mail);
    const last = await st.get(rlKey);
    if (last && Date.now() - Number(last) < 60000) return json(429, { ok: false, error: '发送太频繁，请 1 分钟后再试' });
    await st.set(rlKey, String(Date.now()));

    const code = String(Math.floor(100000 + Math.random() * 900000));
    await st.set('c:' + mail, JSON.stringify({ h: sha(mail + ':' + code), exp: Date.now() + 300000, tries: 0 }));

    const r = await sendMail(mail, code);
    if (!r.ok) return json(502, { ok: false, error: '邮件发送失败 ' + r.status, detail: r.text.slice(0, 200) });
    return json(200, { ok: true, msg: '验证码已发送到 ' + mail });
  }

  /* ---------- 校验验证码 ---------- */
  if ('verify' in q) {
    const mail = String(q.mail || '').trim().toLowerCase();
    const code = String(q.code || '').trim();
    const MASTER = process.env.AUTH_CODE || '';
    if (MASTER && code === MASTER) {
      const exp0 = Date.now() + 30 * 24 * 3600 * 1000;
      const p0 = (mail || 'guest') + '|' + exp0;
      return json(200, { ok: true, mail: mail || 'guest', token: Buffer.from(p0).toString('base64') + '.' + sign(p0), exp: exp0, mode: 'master' });
    }
    const st = await store();
    const raw = await st.get('c:' + mail);
    if (!raw) return json(400, { ok: false, error: '请先获取验证码' });
    const rec = JSON.parse(raw);
    if (Date.now() > rec.exp) return json(400, { ok: false, error: '验证码已过期，请重新获取' });
    if (rec.tries >= 5) return json(429, { ok: false, error: '尝试次数过多，请重新获取' });
    if (sha(mail + ':' + code) !== rec.h) {
      rec.tries += 1;
      await st.set('c:' + mail, JSON.stringify(rec));
      return json(400, { ok: false, error: '验证码不正确' });
    }
    await st.set('c:' + mail, JSON.stringify({ h: rec.h, exp: 0, tries: 99 }));
    const exp = Date.now() + 30 * 24 * 3600 * 1000;
    const payload = mail + '|' + exp;
    return json(200, { ok: true, mail, token: Buffer.from(payload).toString('base64') + '.' + sign(payload), exp });
  }

  /* ---------- 代理对话（原有逻辑） ---------- */
  if (token !== APP_TOKEN) return { statusCode: 401, headers: cors, body: 'unauthorized' };

  if ('test' in q) {
    const r = await fetch(UPSTREAM + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + API_KEY },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '用一句话介绍你自己' }],
        max_tokens: 60,
      }),
    });
    return { statusCode: 200, headers: cors, body: 'HTTP ' + r.status + '\n' + (await r.text()) };
  }

  let raw = event.body || '';
  if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (e) {
    return { statusCode: 400, headers: cors, body: 'bad json' };
  }

  const r = await fetch(UPSTREAM + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + API_KEY },
    body: JSON.stringify(payload),
  });

  return {
    statusCode: r.status,
    headers: { ...cors, 'content-type': 'application/json' },
    body: await r.text(),
  };
};
