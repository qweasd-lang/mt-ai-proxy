// AI 代理（Netlify Function）— Key 只存在 Netlify 环境变量里
const UPSTREAM = process.env.UPSTREAM || 'https://api.deepseek.com/v1';
const API_KEY = process.env.API_KEY || '';
const APP_TOKEN = process.env.APP_TOKEN || '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-app-token',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: cors, body: '' };
  }

  const q = event.queryStringParameters || {};
  const token = q.token || event.headers['x-app-token'] || '';

  if ('config' in q) {
    return {
      statusCode: 200,
      headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({
        version: '5.2.6',
        defaultModel: 'deepseek-v4-pro',
        temperature: 0.7,
        sysPrompt: '你是MT聊天助手，一个专业的中文AI助手。始终使用简体中文回复。',
        models: [
          { id: 'deepseek-v4-pro', name: 'DeepSeek-4Pro', desc: '文字' },
          { id: 'deepseek-flash', name: 'DeepSeek-flash', desc: '文字+图片' },
        ],
        announcement: '',
      }),
    };
  }

  if ('ping' in q) {
    return {
      statusCode: 200,
      headers: cors,
      body:
        (token === APP_TOKEN ? 'ok' : 'unauthorized') +
        ' | APP_TOKEN=' + (APP_TOKEN ? 'SET' : 'MISSING') +
        ' | UPSTREAM=' + UPSTREAM +
        ' | API_KEY=' + (API_KEY ? 'SET' : 'MISSING'),
    };
  }

  if (token !== APP_TOKEN) {
    return { statusCode: 401, headers: cors, body: 'unauthorized' };
  }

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
