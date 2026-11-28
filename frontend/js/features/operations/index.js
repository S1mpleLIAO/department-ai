import { can } from '../../core/session.js'
import { e, btn } from './ui.js'
import { reports } from './reports.js'
import { inventory } from './inventory.js'

export function renderOperations() {
  const host = document.querySelector('#content')
  host.innerHTML =
    '<div class="ops"><nav class="ops-tabs" aria-label="机房运维页面"></nav><section class="panel ops-panel"></section></div>'
  const nav = host.querySelector('.ops-tabs'),
    panel = host.querySelector('.ops-panel')
  function show(tab) {
    nav.innerHTML = [
      ['tickets', '报修记录'],
      ['inventory', '库存与维保']
    ]
      .map(([id, label]) => btn('tab', label, id, id === tab))
      .join('')
    nav.querySelector('.primary').setAttribute('aria-current', 'page')
    panel.replaceChildren()
    const root = document.createElement('div')
    panel.append(root)
    root.innerHTML = '<p class="loading">正在读取…</p>'
    const open = tab === 'tickets' ? reports : inventory
    open(root).catch((err) => {
      root.innerHTML = '<p role="alert">' + e(err.message) + '</p>' + btn('retry', '重试')
      root.onclick = () => show(tab)
    })
  }
  nav.onclick = (event) => {
    const b = event.target.closest('button')
    if (b) show(b.dataset.id)
  }
  if (can('operations.read')) show('tickets')
}
