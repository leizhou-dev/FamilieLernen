// AI 出题页：选主题 → 生成 → 校验 → 练习；下面列出本设备保存的 AI 练习。
import * as S from '../store.js';
import { course } from '../registry.js';
import { t, tr } from '../i18n.js';
import { h, go, put, group, row, segmented, ico, iconTile, backLink, pageHeader, confirmBox, toast, chip } from '../ui.js';
import { loadCourse, findItems } from '../content.js';
import * as AI from '../ai.js';
import { avatarButton } from './common.js';
import { typeTile } from './structured.js';

const errText = (e) => t('ai.err.' + (e.code || 'http'), { msg: e.message || '' });

export async function renderAi(root, id) {
  const reg = course(id);
  const c = await loadCourse(id);
  const tpl = AI.template(c);
  if (!tpl) return go(`#/s/${id}`);
  const enrolled = S.isActive(id);
  if (!enrolled) { if (reg.parent) S.addCourse(reg.parent); S.addCourse(id); }

  put(root, 'append', pageHeader(t('ai.title'), {
    sub: tr(reg.title), leading: backLink(`#/s/${id}`, tr(reg.title)), trailing: avatarButton(),
  }));

  if (!AI.hasKey()) {
    put(root, 'append', h('div', { class: 'card ai-card', 'data-ai-nokey': '' },
      iconTile('sparkles', 'var(--purple)', 44),
      h('p', {}, t('ai.needKey')),
      h('button', { type: 'button', class: 'primary', onclick: () => go('#/settings') }, ico('gear', 16, 2.2), t('ai.toSettings'))));
  } else {
    const st = { topic: tpl.topics[0].id, count: 15 };
    const topicSel = h('select', { class: 'ai-select', 'data-ai-topic': '', onchange: (e) => { st.topic = e.target.value; } },
      tpl.topics.map((x) => h('option', { value: x.id }, x.title)));
    const focus = h('textarea', { class: 'text-input ai-focus', rows: 2, 'data-ai-focus': '', placeholder: t('ai.focusPh') });
    const status = h('div', { class: 'ai-status', 'aria-live': 'polite' });
    const btn = h('button', { type: 'button', class: 'primary big', 'data-ai-go': '' }, ico('sparkles', 18, 2.2), t('ai.generate'));
    btn.onclick = async () => {
      btn.disabled = true;
      put(status, 'replaceChildren', h('p', { class: 'muted' }, h('span', { class: 'spinner' }), ' ', t('ai.busy')));
      try {
        const refs = AI.recentMistakes(id);
        const found = refs.length ? await findItems(id, refs) : [];
        const mistakes = found.map((f) => f.item.prompt).filter(Boolean);
        const { set, dropped } = await AI.generate(id, c, { ...st, focus: focus.value.trim(), mistakes });
        const n = set.activities[0].items.length;
        put(status, 'replaceChildren', h('div', { class: 'card ai-result', 'data-ai-result': '' },
          h('p', { class: 'ai-ready' }, ico('checkCircle', 20, 2.2, 'ok-ico'), h('span', {}, t('ai.ready', { n }))),
          dropped.length ? h('details', { class: 'small muted' }, h('summary', {}, t('ai.dropped', { n: dropped.length })),
            h('ul', {}, dropped.map((d) => h('li', {}, `${d.prompt} — ${d.reason}`)))) : null,
          h('button', { type: 'button', class: 'primary big', 'data-ai-start': '', onclick: () => go(`#/play/${id}/${set.id}/${set.activities[0].id}`) },
            ico('play', 18, 2.2), t('common.start'))));
        drawList();
      } catch (e) {
        console.warn(e);
        put(status, 'replaceChildren', h('div', { class: 'card ai-error', 'data-ai-error': e.code || 'http' }, h('p', {}, errText(e))));
      }
      btn.disabled = false;
    };
    put(root, 'append',
      group(t('ai.topic'), [h('div', { class: 'seg-row' }, topicSel)]),
      group(t('ai.count'), [h('div', { class: 'seg-row' }, segmented([[10, '10'], [15, '15'], [20, '20'], [25, '25']], st.count, (v) => { st.count = Number(v); }, 'data-ai-count'))]),
      group(t('ai.focus'), [h('div', { class: 'seg-row' }, focus)], t('ai.focusNote')),
      btn, status);
  }

  const listBox = h('div', {});
  const drawList = () => {
    const list = AI.sets(id);
    const pr = S.progress(id);
    put(listBox, 'replaceChildren', list.length ? group(t('ai.saved'), list.map((s) => {
      const a = s.activities[0];
      const done = !!pr.done[a.id];
      return row({
        icon: typeTile('test', 34), title: s.title,
        sub: t('common.items', { n: a.items.length }) + (done ? ' · ' + t('common.completed') : ''),
        detail: h('span', { class: 'row-actions' },
          h('button', { type: 'button', class: (done ? 'secondary' : 'primary') + ' sm', 'data-ai-play': s.id, onclick: (e) => { e.stopPropagation(); go(`#/play/${id}/${s.id}/${a.id}` + (done ? '?restart=1' : '')); } },
            done ? t('ai.again') : t('common.start')),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('common.delete'), 'data-ai-del': s.id, onclick: async (e) => {
            e.stopPropagation();
            if (await confirmBox(t('ai.delConfirm'), { okText: t('common.delete'), danger: true })) { AI.removeSet(id, s.id); drawList(); toast(t('ai.deleted')); }
          } }, ico('trash', 16, 2.2))),
        attrs: { 'data-ai-set': s.id },
      });
    }), t('ai.savedNote')) : null);
  };
  drawList();
  put(root, 'append', listBox);
}

/** 课程首页上的入口行 */
export function aiEntry(id, c) {
  if (!c.aiEnabled) return null;
  const n = AI.sets(id).length;
  return group(null, [row({
    icon: iconTile('sparkles', 'var(--purple)', 40), title: t('ai.title'),
    sub: n ? t('ai.savedCount', { n }) : t('ai.entrySub'), detail: AI.hasKey() ? null : chip(t('ai.noKey')),
    chev: true, href: `#/ai/${id}`, attrs: { 'data-ai-entry': id },
  })]);
}

/* ---------- 设置页：AI 接口 ---------- */
export function aiSettingsGroup() {
  const cfg = AI.config();
  const field = (k, attrs) => {
    const el = h('input', { class: 'inline-input ai-input', value: cfg[k], autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'data-ai-cfg': k, ...attrs });
    el.addEventListener('change', () => { AI.setConfig({ [k]: el.value.trim() || AI.DEFAULT_CFG[k] }); if (!el.value.trim()) el.value = AI.config()[k]; });
    return el;
  };
  const key = field('key', { type: 'password', placeholder: 'sk-…' });
  key.addEventListener('change', () => { AI.setConfig({ key: key.value.trim() }); });
  const status = h('p', { class: 'small muted ai-test-status', 'aria-live': 'polite' });
  return group(t('ai.settings'), [
    h('div', { class: 'seg-row' }, h('div', { class: 'field-label' }, t('ai.key')), key),
    h('div', { class: 'seg-row' }, h('div', { class: 'field-label' }, t('ai.model')), field('model')),
    h('div', { class: 'seg-row' }, h('div', { class: 'field-label' }, t('ai.baseUrl')), field('baseUrl')),
    row({
      icon: iconTile('checkCircle', 'var(--green)', 30), title: t('ai.test'), cls: 'row-accent', attrs: { 'data-ai-test': '' },
      onClick: async () => {
        AI.setConfig({ key: key.value.trim() });
        status.textContent = t('ai.busyShort');
        try { await AI.testConnection(); status.textContent = t('ai.testOk'); } catch (e) { status.textContent = errText(e); }
      },
    }),
    row({
      icon: iconTile('trash', 'var(--red)', 30), title: t('ai.removeKey'), cls: 'row-destructive',
      onClick: () => { AI.setConfig({ key: '' }); key.value = ''; status.textContent = t('ai.keyRemoved'); },
    }),
    status,
  ], t('ai.keyNote'));
}
