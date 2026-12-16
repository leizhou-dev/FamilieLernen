// AI 出题：调用 OpenAI（或兼容接口）生成练习，程序校验后存在本设备上。
// 密钥只保存在当前设备的 localStorage，不进备份、不进代码、不上传到 GitHub。
import { file, hasFile } from './vault.js';
import * as S from './store.js';

const CFG_KEY = 'familienlernen.ai.cfg';
const SETS_KEY = 'familienlernen.ai.sets';
export const DEFAULT_CFG = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.6-terra', key: '' };

const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
export const config = () => ({ ...DEFAULT_CFG, ...readJSON(CFG_KEY, {}) });
export function setConfig(patch) {
  const c = { ...config(), ...patch };
  localStorage.setItem(CFG_KEY, JSON.stringify(c));
  return c;
}
export const hasKey = () => !!config().key;

/* ---------- 课程的 AI 模板（加密内容里的 <课程>/ai.json） ---------- */
export function template(courseContent) {
  const p = courseContent._base + 'ai.json';
  return hasFile(p) ? file(p) : null;
}

/* ---------- 本设备保存的 AI 练习 ---------- */
export const sets = (courseId) => readJSON(SETS_KEY, {})[courseId] || [];
function writeSets(courseId, list) {
  const all = readJSON(SETS_KEY, {});
  all[courseId] = list;
  localStorage.setItem(SETS_KEY, JSON.stringify(all));
}
export function addSet(courseId, set) { writeSets(courseId, [set, ...sets(courseId)].slice(0, 30)); }
export function removeSet(courseId, setId) { writeSets(courseId, sets(courseId).filter((s) => s.id !== setId)); }

/** 作为一个虚拟“主题”挂到课程上，练习引擎照常使用 */
export function virtualStage(courseId) {
  const list = sets(courseId);
  return {
    id: 'ai', code: 'AI', kind: 'ai',
    title: { zh: 'AI 练习', en: 'AI practice', de: 'AI-Übungen' },
    units: list.map((s) => ({ id: s.id, title: s.title, activities: s.activities, ai: true, createdAt: s.createdAt })),
  };
}

/* ---------- 冠词规则（与 tools/deutsch4/data.py 相同） ---------- */
const DEF = { m: ['der', 'dem', 'den'], f: ['die', 'der', 'die'], n: ['das', 'dem', 'das'], pl: ['die', 'den', 'die'] };
const END = { m: ['', 'em', 'en'], f: ['e', 'er', 'e'], n: ['', 'em', ''], pl: ['e', 'en', 'e'] };
const CASE_IX = { 1: 0, 3: 1, 4: 2 };
const GEN = { der: 'm', die: 'f', das: 'n' };
const BASES = ['der', 'ein', 'kein', 'mein', 'dein', 'sein', 'ihr', 'unser', 'euer'];

export function articleForm(base, genus, number, kase) {
  const g = number === 'pl' ? 'pl' : GEN[genus];
  const i = CASE_IX[kase];
  if (!g || i == null || !BASES.includes(base)) return null;
  if (base === 'der') return DEF[g][i];
  if (base === 'ein' && g === 'pl') return null;
  const end = END[g][i];
  return base === 'euer' && end ? 'eur' + end : base + end;
}

const words = (s) => String(s).toLowerCase().split(/[^a-zäöüß]+/).filter(Boolean);
const clean = (s) => String(s ?? '').trim();

/** 校验一题；返回 {item} 或 {reason} */
export function checkItem(raw, lexicon) {
  const prompt = clean(raw.prompt);
  const exDe = clean(raw.explain_de); const exZh = clean(raw.explain_zh);
  if (!prompt || prompt.length > 400) return { reason: 'Aufgabentext fehlt' };
  if (!exDe && !exZh) return { reason: 'Erklärung fehlt' };
  const explain = { de: exDe, zh: exZh };
  let item; let correct;
  if (raw.kind === 'choice') {
    const options = (raw.options || []).map(clean).filter(Boolean);
    const ai = Number(raw.answer_index);
    if (options.length < 2 || options.length > 5) return { reason: 'Optionen' };
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return { reason: 'doppelte Optionen' };
    if (!Number.isInteger(ai) || ai < 0 || ai >= options.length) return { reason: 'Lösung fehlt' };
    correct = options[ai];
    item = { kind: 'choice', prompt, options, answer: ai, explain };
  } else if (raw.kind === 'input') {
    const answers = [...new Set((raw.answers || []).map(clean).filter(Boolean))];
    if (!answers.length || answers.some((a) => a.length > 60)) return { reason: 'Lösung fehlt' };
    correct = answers[0];
    item = { kind: 'input', prompt, answer: answers, explain };
  } else return { reason: 'Aufgabentyp' };

  const c = raw.check;
  if (c && c.noun) {
    const noun = clean(c.noun); const genus = clean(c.genus).toLowerCase();
    const known = lexicon?.[noun];
    if (known && known !== genus) return { reason: `Genus: ${known} ${noun}, nicht ${genus}` };
    const expect = articleForm(clean(c.base).toLowerCase(), genus, c.number === 'pl' ? 'pl' : 'sg', Number(c.case));
    if (!expect) return { reason: 'Artikelangabe unklar' };
    if (clean(c.form).toLowerCase() !== expect) return { reason: `Form: ${expect}, nicht ${c.form}` };
    if (!words(correct).includes(expect)) return { reason: `Lösung passt nicht zu ${expect}` };
    if (item.kind === 'choice' && item.options.some((o, i) => i !== item.answer && words(o).join(' ') === words(correct).join(' '))) return { reason: 'doppelte Lösung' };
  }
  return { item };
}

/* ---------- 调用接口 ---------- */
const nullable = (t) => ({ anyOf: [t, { type: 'null' }] });
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['kind', 'prompt', 'options', 'answer_index', 'answers', 'explain_de', 'explain_zh', 'check'],
        properties: {
          kind: { type: 'string', enum: ['choice', 'input'] },
          prompt: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          answer_index: { type: 'integer' },
          answers: { type: 'array', items: { type: 'string' } },
          explain_de: { type: 'string' },
          explain_zh: { type: 'string' },
          check: nullable({
            type: 'object', additionalProperties: false,
            required: ['noun', 'genus', 'number', 'case', 'base', 'form'],
            properties: {
              noun: { type: 'string' }, genus: { type: 'string', enum: ['der', 'die', 'das'] },
              number: { type: 'string', enum: ['sg', 'pl'] }, case: { type: 'integer', enum: [1, 3, 4] },
              base: { type: 'string', enum: BASES }, form: { type: 'string' },
            },
          }),
        },
      },
    },
  },
};

export class AiError extends Error {
  constructor(code, detail) { super(detail || code); this.code = code; }
}

async function call(cfg, messages, structured) {
  const body = { model: cfg.model, messages };
  body.response_format = structured
    ? { type: 'json_schema', json_schema: { name: 'uebungen', strict: true, schema: SCHEMA } }
    : { type: 'json_object' };
  let res;
  try {
    res = await fetch(cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
      body: JSON.stringify(body),
    });
  } catch { throw new AiError('network'); }
  const txt = await res.text();
  if (!res.ok) {
    let msg = txt;
    try { msg = JSON.parse(txt).error?.message || txt; } catch { /* Text */ }
    if (res.status === 401) throw new AiError('auth', msg);
    if (res.status === 429) throw new AiError('quota', msg);
    if (res.status === 404 || (res.status === 400 && /model/i.test(msg) && /not exist|not found|does not have access/i.test(msg))) throw new AiError('model', msg);
    if (structured && res.status === 400 && /response_format|json_schema/i.test(msg)) return call(cfg, messages, false);
    throw new AiError('http', `${res.status}: ${msg.slice(0, 300)}`);
  }
  const content = JSON.parse(txt).choices?.[0]?.message?.content || '';
  try { return JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new AiError('format'); }
}

/** 最近的错题记录（含 unitId/activityId），由调用方换成题干 */
export function recentMistakes(courseId, max = 12) {
  return S.openWrong(courseId).sort((a, b) => b.at - a.at).slice(0, max);
}

/**
 * 生成一套练习。opts = {topic, count, focus, mistakes: [题干]}
 * 返回 {set, dropped:[{prompt, reason}]}
 */
export async function generate(courseId, courseContent, { topic, count = 15, focus = '', mistakes = [] }) {
  const cfg = config();
  if (!cfg.key) throw new AiError('nokey');
  const tpl = template(courseContent);
  if (!tpl) throw new AiError('notemplate');
  const tp = tpl.topics.find((x) => x.id === topic) || tpl.topics[0];
  const ask = Math.round(count * 1.25) + 1;
  const user = [
    `Thema: ${tp.title} – ${tp.focus}`,
    `Erstelle ${ask} abwechslungsreiche Aufgaben (gemischt choice und input).`,
    focus ? `Wunsch der Eltern: ${focus}` : null,
    mistakes.length ? `Diese Aufgaben hat das Kind zuletzt falsch gelöst. Übe dieselben Schwierigkeiten mit NEUEN Sätzen:\n- ${mistakes.join('\n- ')}` : null,
    'Antworte nur mit JSON im vorgegebenen Format.',
  ].filter(Boolean).join('\n\n');
  const data = await call(cfg, [{ role: 'system', content: tpl.system }, { role: 'user', content: user }], true);
  const raw = Array.isArray(data?.items) ? data.items : [];
  const items = []; const dropped = []; const seen = new Set();
  for (const r of raw) {
    const res = checkItem(r, tpl.lexicon);
    if (res.reason) { dropped.push({ prompt: clean(r?.prompt), reason: res.reason }); continue; }
    if (seen.has(res.item.prompt)) continue;
    seen.add(res.item.prompt);
    items.push(res.item);
    if (items.length >= count) break;
  }
  if (!items.length) throw new AiError('empty', dropped.map((d) => d.reason).join('; '));
  const stamp = Date.now().toString(36);
  const id = 'ai-' + stamp;
  const d = new Date();
  const title = `${tp.title} · ${d.getDate()}.${d.getMonth() + 1}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  items.forEach((it, i) => { it.id = `${id}-${String(i + 1).padStart(2, '0')}`; });
  const set = {
    id, title, topic: tp.id, createdAt: Date.now(), model: cfg.model,
    activities: [{ id: id + '-a1', type: 'test', title: `AI · ${tp.title}`, items }],
  };
  addSet(courseId, set);
  return { set, dropped };
}

/** 测试连接：发一个很小的请求 */
export async function testConnection() {
  const cfg = config();
  if (!cfg.key) throw new AiError('nokey');
  const r = await call(cfg, [{ role: 'user', content: 'Antworte nur mit JSON: {"items": []}' }], true);
  return Array.isArray(r?.items);
}
