import { movementLabel } from './movement-label.js'
import { can, identity, spaceId, fileUrl } from '../../core/session.js'
import { request } from '../../core/http.js'
import { dialogContent, confirmAction } from '../../ui/dialog.js'
import { toast } from '../../ui/feedback.js'
import {
  listen,
  e,
  api,
  btn,
  field,
  input,
  area,
  select,
  options,
  table,
  row,
  val,
  time,
  form,
  pager,
  allPages
} from './ui.js'
import { makeRepairPdf } from './pdf.js'

const partCategories = [
  ['GPU', /GPU|显卡/i], ['硬盘', /硬盘|固态|SSD|HDD|NVMe/i],
  ['内存', /内存|DIMM|DDR/i], ['CPU', /CPU|处理器/i],
  ['网络', /网卡|网络|CX[ -]?\d|DPU|光模块|NIC/i],
  ['供电', /电源|供电|PSU/i], ['机箱与附件', /机箱|挡板|导风罩|TPM/i]
]
function categoryOf(part) {
  const name = part.split(' · ')[0]
  return partCategories.find(([, pattern]) => pattern.test(name))?.[0] || '其他'
}
function categoryOptions(parts) {
  const present = new Set(parts.map(categoryOf))
  const names = [...partCategories.map(([name]) => name), '其他'].filter(name => present.has(name))
  return options([['', parts.length ? '请选择硬件类型' : '此节点暂无部件'], ...names.map(name => [name, name])])
}

// The node API and repair snapshots both store the complete component label.
const serialMarker = ' · SN：'
function partSerial(part) {
  const offset = part.indexOf(serialMarker)
  return offset < 0 ? '' : part.slice(offset + serialMarker.length)
}

function editInstalledParts(container, parts) {
  let nextOrder = parts.length
  for (const type of [...partCategories.map(([name]) => name), '其他']) {
    const group = document.createElement('details')
    group.className = 'ops-config-group'
    group.innerHTML = '<summary>' + e(type) + ' <span></span></summary><div data-rows></div>' +
      '<button type="button" class="button small">＋ 添加部件</button>'
    container.append(group)
    const rows = group.querySelector('[data-rows]')
    const addButton = group.lastElementChild
    const count = () => { group.querySelector('summary span').textContent = rows.children.length + ' 项' }
    function addRow(part, order) {
      const row = document.createElement('div')
      row.className = 'ops-config-row'
      row.dataset.order = order
      row.dataset.type = type
      row.dataset.original = part
      const base = part.split(serialMarker)[0]
      const [name, ...model] = base.split(' · ')
      const serial = partSerial(part)
      row.innerHTML = '<label>名称 / 位置' + input('partName', name, 'text', false) + '</label>' +
        '<label>型号（选填）' + input('partModel', model.join(' · '), 'text', false) + '</label>' +
        '<button type="button" class="button small">移除</button>' +
        (serial ? '<small>序列号　' + e(serial) + '</small>' : '')
      rows.append(row)
      row.querySelector('button').onclick = () => {
        row.remove()
        count()
        addButton.focus()
        group.dispatchEvent(new Event('change', { bubbles: true }))
      }
      count()
      return row
    }
    parts.forEach((part, order) => {
      if (categoryOf(part) === type) addRow(part, order)
    })
    addButton.onclick = () => {
      addRow('', nextOrder++).querySelector('input').focus()
      group.dispatchEvent(new Event('change', { bubbles: true }))
    }
    count()
  }
  return () => {
    const labels = new Set()
    const rows = [...container.querySelectorAll('.ops-config-row')].sort((a,b) => a.dataset.order - b.dataset.order)
    for (const row of rows) {
      const nameField = row.querySelector('[name=partName]')
      const modelField = row.querySelector('[name=partModel]')
      const original = row.dataset.original
      let name = nameField.value.trim()
      const model = modelField.value.trim()
      function invalid(message) {
        row.closest('details').open = true
        nameField.focus()
        throw Error(message)
      }
      let label = original
      if (!original || name !== nameField.defaultValue || model !== modelField.defaultValue) {
        if (!name) invalid('请填写部件名称或位置')
        if (name.includes(' · ') || (name + ' · ' + model).includes(serialMarker))
          invalid('请将名称、型号分栏填写，序列号通过「补录序列号」登记')
        const type = row.dataset.type
        if (categoryOf(name) === '其他' && type !== '其他') name = type + ' ' + name
        if (categoryOf(name) !== type) invalid('请在对应的硬件类型中添加该部件')
        label = name + (model ? ' · ' + model : '') + (partSerial(original) ? serialMarker + partSerial(original) : '')
      }
      if (Array.from(label).length > 200) invalid('单项部件信息最多 200 个字符')
      if (labels.has(label)) invalid('该部件已存在，请核对名称和位置')
      labels.add(label)
    }
    return [...labels]
  }
}

const undecided = '待确定'
const planText = (ticket) => ticket?.next_step === undecided ? '' : ticket?.next_step || ''
const planField = (ticket) => field('后续安排（选填）', input('next', planText(ticket), 'text', false))

function setupPartRows(nodeParts, previous) {
  const list = dialogContent.querySelector('[data-part-rows]')
  const add = dialogContent.querySelector('[data-add-part]')
  const available = [...new Set([...nodeParts, ...previous])]
  list.replaceChildren()
  function sync() {
    const controls = [...list.querySelectorAll('[name=part]')]
    const selected = new Set(controls.map(control => control.value).filter(Boolean))
    for (const control of controls) {
      for (const option of control.options) {
        option.disabled = selected.has(option.value) && option.value !== control.value
      }
    }
    add.disabled = selected.size >= available.length || controls.some(control => !control.value)
  }
  function addRow(part) {
    const row = document.createElement('div')
    row.className = 'ops-part-row'
    row.innerHTML = '<select aria-label="硬件类型" required>' + categoryOptions(available) + '</select>' +
      '<div><select name="part" aria-label="具体部件" required></select>' +
      '<input type="search" aria-label="搜索部件" placeholder="按名称、型号或序列号筛选"></div>' +
      '<button type="button" class="button small">移除</button>'
    list.append(row)
    const [category, slot] = row.querySelectorAll('select')
    const search = row.querySelector('input')
    category.value = part ? categoryOf(part) : ''
    function populate(value) {
      const term = search.value.trim().toLowerCase()
      const candidates = available.filter(p => categoryOf(p) === category.value && p.toLowerCase().includes(term))
      slot.innerHTML = options([['', !category.value ? '请先选择硬件类型' :
        candidates.length ? '选择具体部件' : '没有匹配的部件'], ...candidates.map(p =>
        [p, nodeParts.includes(p) ? p : p + '（报修时记录）'])])
      slot.value = value
      slot.disabled = !category.value
      search.hidden = !category.value || !!slot.value
      sync()
    }
    category.onchange = () => { search.value = ''; populate('') }
    search.oninput = () => populate('')
    slot.onchange = () => {
      const selected = slot.value
      search.value = ''
      populate(selected)
    }
    row.querySelector('button').onclick = () => {
      row.remove()
      sync()
      add.focus()
    }
    populate(part)
    return category
  }
  previous.forEach(addRow)
  add.onclick = () => addRow('').focus()
  sync()
}
const localTime = () => {
  const now = new Date()
  return new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const fileLink = (t, f) => fileUrl('/api/operations/tickets/' + t.id + '/files/' + f.id)
function imageInputs() {
  return field(
    '现场截图（可多选或粘贴，每张最多 2 MB）',
    '<input type="file" multiple accept="image/png,image/jpeg,image/webp" name="images"><div class="ops-images" data-images></div>'
  )
}
function evidencePicker(action) {
  const files = []
  const fileInput = dialogContent.querySelector('[name="images"]'),
    preview = dialogContent.querySelector('[data-images]')
  const status = document.createElement('small')
  status.setAttribute('role', 'status')
  fileInput.after(status)
  function add(items) {
    for (const file of items) {
      if (
        file.size > 2 * 1024 * 1024 ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
      ) {
        toast('请选择 PNG、JPEG 或 WebP 图片，每张最多 2 MB。', true)
        continue
      }
      files.push(file)
    }
    status.textContent = files.length ? "已选择 " + files.length + " 张" : ""
    preview.replaceChildren(
      ...files.map((f, i) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'button small'
        button.textContent = f.name + ' ×'
        button.title = '移除截图'
        button.onclick = () => {
          files.splice(i, 1)
          add([])
        }
        return button
      })
    )
  }
  fileInput.onchange = () => {
    add(fileInput.files)
    fileInput.value = ''
  }
  const dialog = dialogContent.closest('dialog')
  const paste = (event) => {
    const images = [...event.clipboardData.items]
      .filter((i) => i.type.startsWith('image/'))
      .map((i) => i.getAsFile())
      .filter(Boolean)
    if (images.length) {
      event.preventDefault()
      add(images)
    }
  }
  dialog.addEventListener('paste', paste)
  dialog.addEventListener('close', () => dialog.removeEventListener('paste', paste), { once: true })
  const read = file => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(Error('截图读取失败'))
    reader.onload = () => resolve({ name: file.name, data: reader.result.split(',')[1] })
    reader.readAsDataURL(file)
  })
  return async () => {
    const selected = files.slice()
    const limit = 6 * 1024 * 1024
    if (selected.reduce((sum, file) => sum + file.size, 0) <= limit) {
      return Promise.all(selected.map(read))
    }
    // Stage bounded requests, then save all references in one operation.
    const endpoint = ['archive', 'reopen'].includes(action) ? 'evidence/review' : 'evidence/report'
    const refs = []
    const space = spaceId
    for (let i = 0; i < selected.length;) {
      const batch = []
      let bytes = 0
      while (i < selected.length && bytes + selected[i].size <= limit) {
        bytes += selected[i].size
        batch.push(selected[i++])
      }
      status.textContent = '正在上传截图，已完成 ' + refs.length + ' / ' + selected.length
      const payload = await Promise.all(batch.map(read))
      if (space !== spaceId) throw Error('当前空间已切换，请重新打开报修')
      const uploaded = await api(endpoint, payload)
      if (uploaded.length !== batch.length) throw Error('截图未完整上传，请重试')
      refs.push(...uploaded)
    }
    if (space !== spaceId || selected.length !== files.length || selected.some((file, i) => files[i] !== file)) {
      throw Error('截图或空间已变更，请重新核对后保存')
    }
    status.textContent = '已上传 ' + refs.length + ' 张，正在保存'
    return refs
  }
}
function stepHeading(step) {
  if (step.kind !== '追加操作') return step.kind
  return step.record_title || (step.operator + ' · ' + time(step.performed))
}
function statusLabel(status) {
  const tone = { '处理中': 'working', '待归档': 'waiting', '已归档': 'closed' }[status] || ''
  return `<span class="ops-status ${tone}">${e(status)}</span>`
}

export async function reports(root) {
  const nodes = await api('nodes')
  let ticket = null,
    offset = 0,
    moves = []
  const manage = can('operations.inventory_manage'),
    write = can('operations.report_update'),
    archive = can('operations.close_ticket')
  async function list() {
    ticket = null
    const p = await api('tickets?offset=' + offset)
    root.innerHTML =
      '<div class="panel-heading"><h2>报修记录</h2><div class="actions">' +
      (manage ? btn('config', '节点配置') : '') +
      (write ? btn('new', '新建报修', '', true) : '') +
      '</div></div>' +
      table(
        ['报修主题', '机房 / 节点', '当前负责人', '状态', '后续安排'],
        p.items.map((t) =>
          row([
            btn('detail', t.title, t.id),
            `<strong class="ops-node">${e(t.node)}</strong><small class="ops-site">${e(t.site)}</small>`,
            e(t.owner_name),
            statusLabel(t.status),
            e(t.status === '已归档' ? '—' : planText(t) || '—')
          ])
        ),
        'ops-tickets'
      ) +
      pager(offset, p.more, 'page')
  }
  async function detail(id) {
    const [t, flows] = await Promise.all([api('tickets/' + id), allPages('movements?ticket=' + id)])
    ticket = t
    moves = flows
    root.innerHTML =
      btn('back', '返回报修记录') +
      '<h2>' +
      e(t.title) +
      '</h2><p class="ops-ticket-meta">' +
      statusLabel(t.status) + ' ' + e([t.site, t.node, '负责人 ' + t.owner_name].join(' · ')) +
      '</p><p>报修部件　' +
      e(t.parts.join('、') || '待关联') +
      '</p>' + (planText(t) && t.status !== '已归档' ? '<p>后续安排　' + e(t.next_step) + '</p>' : '') +
      '<div class="actions">' +
      (write && t.status === '处理中'
        ? btn('append', '追加操作与截图', '', true) + btn('submit', '提交归档')
        : '') +
      (archive && t.status === '待归档'
        ? btn('archive', '确认归档', '', true) + btn('reopen', '退回补充')
        : '') +
      ((t.status === '处理中' ? write : archive) ? btn('edit-ticket', '修改基本信息') : '') +
      btn('pdf', '导出 PDF') +
      (archive && manage ? '<button type="button" class="button small danger" data-action="delete-ticket">删除报修</button>' : '') +
      '</div>' +
      '<h3>操作记录</h3>' +
      t.steps
        .map(
          (s, i) =>
            `<article class="ops-step"><h4>${i + 1}. ${e(stepHeading(s))}</h4>${s.kind !== '追加操作' || s.record_title ? '<small>' + e(time(s.performed)) + ' · 操作人 ' + e(s.operator) + '</small>' : ''}<p>${e(s.body)}</p><div class="ops-images">${s.files.map((f) => `<a href="${e(fileLink(t, f))}" target="_blank" rel="noopener"><img loading="lazy" src="${e(fileLink(t, f))}" alt="${e(f.name)}"></a>`).join('')}</div></article>`
        )
        .join('') +
      (moves.length
        ? '<h3>关联库存流水</h3>' +
          table(
            ['物料', '业务', '数量', '操作人', '去向'],
            moves.map((f) =>
              row([e(f.material_name), e(movementLabel(f.kind)), e(f.qty), e(f.actor), e(f.recipient || f.note)])
            )
          )
        : '')
  }
  function editTicket() {
    const t = ticket
    form('修改基本信息',
      '<div class="ops-editor">' + field('标题', input('title', t.title)) +
      field('当前负责人', input('owner', t.owner_name)) +
      (t.status === '已归档' ? '' : planField(t)) + '</div>',
      () => api('tickets/' + t.id, {
        title: val('title'), owner_name: val('owner'),
        next_step: t.status === '已归档' ? t.next_step : val('next') || undecided,
        last_step: t.steps.at(-1).id
      }, 'PUT'),
      () => detail(t.id))
  }
  function editor(action) {
    const creating = action === 'new',
      t = creating ? null : ticket
    const supportsRecordTitle = action === 'append' && t.steps.some(step => Object.hasOwn(step, 'record_title'))
    if (creating && !nodes.length) throw Error('请先由库存管理员添加节点')
    const title = {
      new: '新建报修',
      append: '追加操作',
      submit: '提交归档',
      archive: '确认归档',
      reopen: '退回补充'
    }[action]
    let images
    form(
      title,
      '<div class="ops-editor">' + (creating
        ? field('标题', input('title')) +
          field(
            '节点',
            select(
              'node',
              nodes.map((n) => [n.id, n.site + ' / ' + n.name])
            )
          )
        : '') +
        (creating || action === 'append'
          ? '<fieldset class="ops-parts"><legend>报修部件（选填）</legend><div data-part-rows></div>' +
            '<button type="button" class="button small" data-add-part>＋ 添加部件</button></fieldset>'
          : '') +
        '<div class="ops-pair">' + field('操作人', input('operator', identity.user.displayName)) +
        field(creating ? '发现时间' : '操作时间', input('performed', localTime(), 'datetime-local')) + '</div>' +
        (supportsRecordTitle ? field('记录标题（选填）', input('recordTitle', '', 'text', false)) : '') +
        field(({ new: '故障现象', submit: '处理结果与复测情况', archive: '验收意见',
          reopen: '需要补充的内容' })[action] || '操作过程及结果', area('body')) +
        imageInputs() +
        field('当前负责人', input('owner', t?.owner_name || identity.user.displayName)) +
        (creating || action === 'append' || action === 'reopen' ? planField(t) : '') +
        '</div>',
      async () => {
        const body = {
          operator: val('operator'),
          performed: new Date(val('performed')).toISOString(),
          body: val('body'),
          owner_name: val('owner'),
          next_step: creating || (dialogContent.querySelector('[name=next]') && val('next') !== planText(t))
            ? val('next') || undecided : '',
          images: await images()
        }
        if (dialogContent.querySelector('[data-part-rows]')) {
          const checked = [...dialogContent.querySelectorAll('[name="part"]')].map(x => x.value)
          if (creating || checked.length !== t.parts.length || checked.some(part => !t.parts.includes(part))) {
            body.parts = checked
          }
        }
        if (supportsRecordTitle && val('recordTitle')) body.record_title = val('recordTitle')
        if (creating) Object.assign(body, { title: val('title'), node_id: val('node') })
        const result = await api(creating ? 'tickets' : 'tickets/' + t.id + '/' + action, body)
        ticket = { id: result.id }
      },
      () => detail(ticket.id)
    )
    function choices() {
      if (!dialogContent.querySelector('[data-part-rows]')) return
      const node = nodes.find(n => n.id === (t?.node_id || val('node')))
      setupPartRows(node?.parts || [], t?.parts || [])
    }
    if (creating) dialogContent.querySelector('[name="node"]').onchange = choices
    choices()
    images = evidencePicker(action)
  }
  function configs() {
    root.innerHTML =
      btn('back', '返回报修记录') +
      '<div class="panel-heading"><h2>节点配置</h2>' +
      btn('add-node', '添加节点') +
      '</div>' +
      table(
        ['机房', '节点', '在机部件', '操作'],
        nodes.map((n) => row([e(n.site), e(n.name), e(n.parts.length), btn('edit-node', '编辑配置', n.id) + (n.parts.length ? btn('node-serial', '补录序列号', n.id) : '')]))
      )
  }
  function recordSerial(node) {
    form(node.name + ' · 补录在机部件序列号',
      '<div class="ops-editor">' +
      field('硬件类型', '<select name="category" required>' + categoryOptions(node.parts) + '</select>') +
      field('具体部件', '<select name="slot" required disabled></select>') +
      field('实物序列号', input('serial')) + '</div>',
      async () => {
        const part = val('slot')
        const serial = val('serial')
        if (!part || !serial || partSerial(part)) throw Error('请选择尚未登记序列号的部件')
        if (node.parts.some(p => partSerial(p).toLowerCase() === serial.toLowerCase()))
          throw Error('该序列号已登记在此节点，请核对实物标签')
        const label = part + serialMarker + serial
        if (Array.from(label).length > 200) throw Error('部件名称和序列号合计不能超过 200 个字符')
        const saved = await api('nodes/' + node.id, {
          site: node.site, name: node.name, revision: node.revision,
          parts: node.parts.map(p => p === part ? label : p)
        }, 'PUT')
        Object.assign(node, saved)
      }, configs)
    const category = dialogContent.querySelector('[name=category]')
    const slot = dialogContent.querySelector('[name=slot]')
    const serial = dialogContent.querySelector('[name=serial]')
    function showSlots() {
      const available = node.parts.filter(p => categoryOf(p) === category.value && !partSerial(p))
      slot.innerHTML = options([['', !category.value ? '请先选择硬件类型' :
        available.length ? '请选择具体部件' : '此类部件均已登记序列号'], ...available.map(p => [p, p])])
      slot.disabled = !available.length
      serial.disabled = true
      serial.value = ''
    }
    category.onchange = showSlots
    slot.onchange = () => {
      serial.value = ''
      serial.disabled = !slot.value
    }
    showSlots()
  }
  function config(n) {
    let readParts
    form(
      n ? '编辑节点配置' : '添加节点',
      '<div class="ops-editor"><div class="ops-pair">' + field('机房', input('site', n?.site || '')) +
        field('节点名', input('name', n?.name || '')) + '</div>' +
        (!n ? '<label class="checkbox"><input type="checkbox" name="defaults" checked>使用 B200 标准配置</label>' : '') +
        '<fieldset class="ops-parts" data-config-parts><legend>在机部件</legend></fieldset></div>',
      async () => {
        const parts = dialogContent.querySelector('[name=defaults]')?.checked ? null : readParts()
        const saved = await api(
          n ? 'nodes/' + n.id : 'nodes',
          {
            site: val('site'),
            name: val('name'),
            revision: n?.revision || 0,
            parts
          },
          n ? 'PUT' : 'POST'
        )
        if (n) Object.assign(n, saved)
        else nodes.push(saved)
      },
      configs
    )
    const groups = dialogContent.querySelector('[data-config-parts]')
    readParts = editInstalledParts(groups, n?.parts || [])
    if (n) {
      for (const name of ['site', 'name'])
        dialogContent.querySelector('[name="' + name + '"]').readOnly = true
    } else {
      const defaults = dialogContent.querySelector('[name=defaults]')
      const sync = () => {
        groups.hidden = groups.disabled = defaults.checked
      }
      defaults.onchange = sync
      sync()
    }
  }
  listen(root, async (action, id) => {
    if (action === 'back') return list()
    if (action === 'page') {
      offset = Number(id)
      return list()
    }
    if (action === 'detail') return detail(id)
    if (action === 'delete-ticket' && archive && manage) {
      const t = ticket
      const space = spaceId
      const confirmed = await confirmAction(
        '确定删除「' + t.title + '」吗？',
        [t.site, t.node, t.status].join(' · ') +
          '。删除后将无法在页面查看这条报修、操作记录和截图，已有库存流水和数量不变。',
        { title: '删除报修记录', confirmLabel: '确认删除' }
      )
      if (!confirmed || space !== spaceId || ticket !== t || !root.isConnected) return
      await request('/api/operations/tickets/' + t.id + '?last_step=' + encodeURIComponent(t.steps.at(-1).id), { method: 'DELETE' })
      if (space !== spaceId || ticket !== t || !root.isConnected) return
      toast('报修记录已删除')
      offset = 0
      root.replaceChildren()
      return list()
    }
    if (action === 'edit-ticket') return editTicket()
    if (action === 'config') return configs()
    if (action === 'add-node') return config(null)
    if (action === 'node-serial' && manage) return recordSerial(nodes.find(n => n.id === id))
    if (action === 'edit-node') return config(nodes.find((n) => n.id === id))
    if (action === 'pdf') {
      const t = ticket,
        loc = identity.spaces.find((s) => s.id === spaceId)?.name
      const blob = await makeRepairPdf(
        {
          id: t.id,
          title: t.title,
          node: t.node,
          location: loc + ' / ' + t.site,
          selected: t.parts,
          next: t.next_step,
          logs: t.steps.map((s) => ({
            kind: s.kind,
            type: stepHeading(s),
            performed: time(s.performed),
            at: s.created_at,
            operator: s.operator,
            body: s.body,
            imgs: s.files.map((f) => ({ name: f.name, src: fileLink(t, f) }))
          }))
        },
        t.status,
        t.status === '已归档'
          ? moves.filter((f) => new Date(f.created_at) <= new Date(t.steps.find(s => s.kind === '确认归档').created_at))
          : moves
      )
      const url = URL.createObjectURL(blob),
        a = document.createElement('a')
      a.href = url
      a.download = '报修-' + t.id + '.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      return
    }
    editor(action)
  })
  await list()
}
