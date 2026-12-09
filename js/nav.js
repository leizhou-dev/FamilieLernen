import * as S from './store.js';
import { course, childrenOf } from './registry.js';
import { t, tr } from './i18n.js';
import { go } from './ui.js';

export function openExternal(c, path = '') {
  S.touchCourse(c.id);
  S.save(true);
  if (c.kind === 'embedded') { location.href = c.path + path; return; } // 同一个 App 内打开
  window.open(c.url + path, '_blank', 'noopener');
}

/** 课程卡片/首页的「继续」 */
export function continueCourse(courseId) {
  const c = course(courseId);
  if (!c) return;
  if (c.kind === 'grade') {
    // 分类：继续最近学过的课程，否则打开分类页
    const enr = S.enrollments();
    const recent = childrenOf(courseId).filter((k) => enr[k.id]?.lastAt).sort((a, b) => enr[b.id].lastAt - enr[a.id].lastAt)[0];
    return recent ? continueCourse(recent.id) : go(`#/course/${courseId}`);
  }
  if (c.kind === 'external' || c.kind === 'embedded') return openExternal(c);
  if (c.kind === 'mathe') { S.touchCourse(courseId); return go('#/mathe'); }
  if (c.kind === 'structured') {
    const pos = S.progress(courseId).pos;
    S.touchCourse(courseId);
    if (pos?.unitId && pos?.activityId) return go(`#/play/${courseId}/${pos.unitId}/${pos.activityId}`);
    return go(`#/s/${courseId}`);
  }
  go(`#/course/${courseId}`);
}

/** 「上次学到」文字 */
export function whereLabel(courseId) {
  const c = course(courseId);
  if (c.kind === 'grade') {
    const enr = S.enrollments();
    const recent = childrenOf(courseId).filter((k) => enr[k.id]?.lastAt).sort((a, b) => enr[b.id].lastAt - enr[a.id].lastAt)[0];
    return recent ? tr(recent.title) : tr(c.title);
  }
  const pos = c.kind === 'structured' ? S.progress(courseId).pos : null;
  if (pos?.activityTitle) return `${pos.activityTitle} (${(pos.index || 0) + 1})`;
  return tr(c.title);
}

/** 返回上一级：分类下的课程回到分类页 */
export const backHref = (c) => (c?.parent ? `#/course/${c.parent}` : '#/courses');
export const backTitle = (c) => (c?.parent ? tr(course(c.parent).title) : t('nav.courses'));
export const courseHref = (c) => (c.kind === 'structured' ? `#/s/${c.id}` : c.kind === 'mathe' ? '#/mathe' : `#/course/${c.id}`);
export const kindLabel = (c) => t('kind.' + (['structured', 'embedded', 'mathe'].includes(c.kind) ? 'native' : c.kind));
