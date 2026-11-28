import { toast } from '../../ui/feedback.js'
import { escapeHtml } from '../../core/dom.js'
import { request } from '../../core/http.js'
import { dialogContent, openDialog } from '../../ui/dialog.js'
export const e = (value) => escapeHtml(value ?? '')
export const api = (path, body, method = 'POST') =>
  request('/api/operations/' + path, body === undefined ? {} : { method, body })
export const btn = (action, label, id = '', primary = false) =>
  `<button type="button" class="button small ${primary ? 'primary' : ''}" data-action="${action}" data-id="${e(id)}">${e(label)}</button>`
export const field = (label, control) => `<div class="field"><label>${e(label)}</label>${control}</div>`
export const input = (name, val = '', type = 'text', required = true) =>
  `<input name="${name}" type="${type}" value="${e(val)}" ${required ? 'required' : ''} maxlength="200">`
export const area = (name, val = '') =>
  `<textarea name="${name}" required maxlength="8000">${e(val)}</textarea>`
export const options = (entries) =>
  entries.map(([id, label]) => `<option value="${e(id)}">${e(label)}</option>`).join('')
export const select = (name, entries) => `<select name="${name}">${options(entries)}</select>`
export const table = (cols, rows, variant = '') =>
  `<div class="table-wrap ops-table ${variant}"><table><thead><tr>${cols.map((c) => '<th scope="col">' + e(c) + '</th>').join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${cols.length}" class="empty">暂无记录</td></tr>`}</tbody></table></div>`
export const row = (cells) => '<tr>' + cells.map((c) => '<td>' + c + '</td>').join('') + '</tr>'
export const val = (name) => dialogContent.querySelector('[name="' + name + '"]')?.value.trim() || ''
export const time = (value) => new Date(value).toLocaleString('zh-CN', { hour12: false })
export function form(title, html, save, refresh) {
  return openDialog(title, '', html, save, { afterSave: refresh, wide: true, guardChanges: true })
}
export function pager(offset, more, action) {
  return offset || more
    ? `<div class="actions">${offset ? btn(action, '上一页', Math.max(0, offset - 50)) : ''}${more ? btn(action, '下一页', offset + 50) : ''}</div>`
    : ''
}
export async function allPages(path) {
  const rows = []
  for (let offset = 0; ; offset += 50) {
    const page = await api(path + (path.includes('?') ? '&' : '?') + 'offset=' + offset)
    rows.push(...page.items)
    if (!page.more) return rows
  }
}
export function listen(root, handler) {
  root.onclick = async (event) => {
    const button = event.target.closest('[data-action]')
    if (!button || !root.contains(button)) return
    button.disabled = true
    try {
      await handler(button.dataset.action, button.dataset.id, button)
    } catch (error) {
      toast(error.message, true)
    } finally {
      button.disabled = false
    }
  }
}
