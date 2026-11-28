import { movementLabel } from './movement-label.js'
import { bindFormLabels } from '../../ui/form.js'
import { can } from '../../core/session.js'
import { dialogContent, openDialog } from '../../ui/dialog.js'
import { toast } from '../../ui/feedback.js'
import {
  listen,
  e,
  api,
  btn,
  field,
  input,
  select,
  table,
  row,
  val,
  time,
  form,
  pager,
  allPages
} from './ui.js'

const conditions = ['可用', '故障', '待核实']
const onHand = (state) => conditions.includes(state)
const choices = (arr) => arr.map((x) => [x, x])
const receiptSerials = () => val('serials').split(/[\n\r\t]+/).map(s => s.trim()).filter(Boolean)
const available = (m) => Number(m.good) + Number(m.bad) + Number(m.pending)
const short = (id) => id?.slice(0, 8) || '—'
function movementTable(items, actions = false) {
  return table(
    ['日期', '物料 / 单据', '业务', '数量', '操作后在库数', '经办人', '关联报修', '去向 / 说明'],
    items.map((f) =>
      row([
        e(time(f.created_at)),
        actions ? btn('movement', f.material_name + ' · ' + short(f.id), f.id) : e(f.material_name),
        e(movementLabel(f.kind)),
        e(f.qty + ' ' + f.measure),
        e(f.balance_after),
        e(f.actor),
        e(f.ticket_title ? f.ticket_node + ' · ' + f.ticket_title : '—'),
        e([f.recipient, f.note].filter(Boolean).join(' · '))
      ])
    )
  )
}
export async function inventory(root) {
  let query = '',
    offset = 0,
    unitOffset = 0,
    expanded = '',
    logMode = false,
    logMaterial = null,
    logOffset = 0
  let entries = [],
    units = [],
    logs = [],
    generation = 0,
    timer,
    autoExpand = false
  const manager = can('operations.inventory_manage')
  root.innerHTML =
    '<div class="panel-heading"><h2>库存与维保</h2><div class="actions">' +
    btn('ledger', '出入库记录') +
    (manager ? btn('material', '新增物料', '', true) : '') +
    '</div></div>' +
    '<label class="field">搜索库存<input type="search" maxlength="200" placeholder="名称、规格、序列号、维保方或备注"></label><div data-results></div>'
  const results = root.querySelector('[data-results]'),
    search = root.querySelector('input[type=search]')
  function runFilter() {
    query = search.value.trim()
    offset = 0
    expanded = ''
    autoExpand = true
    unitOffset = 0
    logMode = false
    generation++
    clearTimeout(timer)
    timer = setTimeout(() => refresh().catch((err) => toast(err.message, true)), 180)
  }
  search.oninput = (ev) => {
    if (!ev.isComposing) runFilter()
  }
  search.oncompositionend = runFilter
  async function refresh() {
    const version = ++generation
    if (logMode) {
      const page = await api(
        'movements?offset=' + logOffset + (logMaterial ? '&material=' + logMaterial.id : '')
      )
      if (version !== generation) return
      logs = page.items
      results.innerHTML =
        btn('back', '返回库存清单') +
        '<h3>' +
        e(logMaterial ? logMaterial.name + ' · 出入库记录' : '出入库记录') +
        '</h3>' +
        movementTable(logs, true) +
        pager(logOffset, page.more, 'log-page')
      return
    }
    const page = await api('materials?q=' + encodeURIComponent(query) + '&offset=' + offset)
    if (version !== generation) return
    entries = page.items
    if (autoExpand && query && entries.length === 1 && entries[0].tracked) {
      const m = entries[0],
        text = (m.name + ' ' + m.note).toLowerCase()
      if (
        query
          .toLowerCase()
          .split(/\s+/)
          .some((word) => !text.includes(word))
      )
        expanded = m.id
    }
    autoExpand = false
    let detail = ''
    const current = entries.find((m) => m.id === expanded)
    if (current) {
      detail = '<div class="actions">' + btn('material-log', '查看出入库记录', current.id) +
        (manager ? (current.tracked ? '' : btn('count', '清点数量', current.id)) + btn('post', '其他操作', current.id) : '') + '</div>'
      if (current.tracked) {
        const p = await api(
          'materials/' + current.id + '/units?q=' + encodeURIComponent(query) + '&offset=' + unitOffset
        )
        if (version !== generation) return
        units = p.items
        detail +=
          table(
            ['序列号 / 实物编号', '状态', '维保方', '到期日', '操作'],
            units.map((u) =>
              row([
                e(u.serial || '序列号待补') + ' · ' + e(short(u.id)),
                e(u.state),
                e(u.vendor || '待核实'),
                e(
                  u.warranty_end
                    ? u.warranty_end +
                        ' · ' +
                        (u.warranty_end < new Date().toLocaleDateString('sv-SE') ? '过保' : '在保')
                    : '待核实'
                ),
                btn('trace', '流转记录', u.id) +
                  (manager
                    ? btn('metadata', '核实资料', u.id) +
                      (onHand(u.state) || u.state === '已领用'
                        ? btn('unit-post', '处理实物', u.id)
                        : u.state === '送修中'
                          ? btn('return-unit', '返还验收', u.id)
                          : '')
                    : '')
              ])
            )
          ) + pager(unitOffset, p.more, 'unit-page')
      } else detail += '<p>按数量管理 · ' + e(available(current) + ' ' + current.measure) + '</p>'
    }
    const rows = entries.flatMap((m) => {
      const cells = [
        e(m.name),
        e(m.measure),
        btn('expand', String(available(m)) + (expanded === m.id ? ' ▴' : ' ▾'), m.id),
        e([m.good, m.bad, m.pending].join(' / ')),
        e(m.repair),
        e(m.note || '—')
      ]
      if (manager) cells.push('<div class="actions">' + btn('receive', '入库', m.id) + btn('issue', '领用', m.id) + '</div>')
      return [
        row(cells),
        ...(m.id === expanded
          ? ['<tr><td colspan="' + cells.length + '" class="ops-drawer">' + detail + '</td></tr>']
          : [])
      ]
    })
    results.innerHTML =
      table(
        ['物料', '单位', '在库数', '可用 / 故障 / 待核实', '送修中', '备注', ...(manager ? ['操作'] : [])],
        rows
      ) + pager(offset, page.more, 'page')
  }
  function countForm(m) {
    const balances = { '可用': Number(m.good), '故障': Number(m.bad), '待核实': Number(m.pending) }
    const id = crypto.randomUUID()
    form('清点数量 · ' + m.name,
      field('清点哪种状态的库存', select('condition', choices(conditions))) +
      field('现场实际数量（' + m.measure + '）', '<input name="actual" type="number" min="0" step="1" required>') +
      '<p data-count-preview aria-live="polite"></p>' +
      field('备注（选填）', input('note', '', 'text', false)),
      async () => {
        const condition = val('condition')
        const expected = balances[condition]
        const difference = Number(val('actual')) - expected
        if (!difference) return
        await api('movements', { id, material_id: m.id, condition, expected_count: expected,
          kind: difference > 0 ? '盘盈' : '盘亏', qty: Math.abs(difference), note: val('note') })
      }, refresh)
    const actual = dialogContent.querySelector('[name=actual]')
    const preview = () => {
      const expected = balances[val('condition')]
      const difference = Number(actual.value) - expected
      const change = difference === 0 ? '数量一致' :
        (difference > 0 ? '将增加 ' : '将减少 ') + Math.abs(difference) + ' ' + m.measure
      dialogContent.querySelector('[data-count-preview]').textContent =
        '系统记录 ' + expected + ' ' + m.measure + (actual.value ? '，' + change : '')
    }
    dialogContent.querySelector('[name=condition]').onchange = () => { actual.value = ''; preview() }
    actual.oninput = preview
    preview()
  }
  async function postForm(m, u = null, prior = null, reverse = false, direct = '') {
    const kinds = reverse
      ? ['冲销']
      : prior
        ? ['原件修回', '厂家换新']
        : u
          ? u.state === '已领用'
            ? ['故障交回']
            : ['状态核实', '盘亏', ...(u.state === '故障' ? ['送修'] : u.state === '可用' ? ['领用'] : [])]
          : m.tracked
            ? ['盘盈', '故障交回']
            : ['状态核实', '故障交回']
    const unitIssue = direct === '领用' && m.tracked
    const batchReceipt = direct === '入库' && m.tracked
    const [tickets, stockUnits] = await Promise.all([
      allPages('tickets'), unitIssue ? allPages('materials/' + m.id + '/units') : []
    ])
    const usable = stockUnits.filter(unit => unit.state === '可用')
    if (!root.isConnected) return
    if (unitIssue && !usable.length) {
      toast('暂无已核实可用的实物。可在库存明细中登记核实结果。', true)
      return
    }
    const id = crypto.randomUUID()
    form(
      (direct ? direct + ' · ' : '') + m.name + (u ? ' · ' + (u.serial || short(u.id)) : ''),
      (direct ? '' : field('要做什么', select('kind', kinds.map(kind => [kind, ({'盘盈': '补登记清点时发现的实物', '盘亏': '登记这件实物未找到'})[kind] || movementLabel(kind)])))) +
        '<div data-post-fields></div>' +
        field(
          '关联报修（选填）',
          select('ticket', [['', '无'], ...tickets.map((t) => [t.id, t.node + ' · ' + t.title])])
        ) +
        field('备注（选填）', input('note', '', 'text', false)),
      async () => {
        const kind = direct || val('kind')
        const qty = Number(val('qty') || 1)
        const serials = batchReceipt ? receiptSerials() : []
        if (serials.length > qty) throw Error('序列号条数超过实收数量，请核对')
        if (new Set(serials.map(s => s.toLowerCase())).size !== serials.length) throw Error('序列号重复，请核对')
        await api('movements', {
          id,
          material_id: m.id,
          kind,
          qty,
          condition: unitIssue ? '可用' : u && onHand(u.state) ? u.state : val('condition') || '待核实',
          result: val('result') || '可用',
          unit_id: unitIssue ? val('issueUnit') : u?.id || null,
          original_id: prior?.id || null,
          ticket_id: val('ticket') || null,
          serial: batchReceipt && qty === 1 ? serials[0] || '' : val('serial'),
          ...(batchReceipt && qty > 1 ? {serials} : {}),
          recipient: val('recipient'),
          note: val('note')
        })
      },
      refresh
    )
    if (prior?.ticket_id) {
      const ticketField = dialogContent.querySelector('[name=ticket]')
      ticketField.value = prior.ticket_id
      ticketField.disabled = true
    }
    function fields() {
      const kind = direct || val('kind'),
        bulk = !m.tracked
      const note = dialogContent.querySelector('[name=note]')
      note.required = kind === '冲销'
      note.labels[0].textContent = note.required ? '撤销原因' : '备注（选填）'
      const needCondition =
        !unitIssue && !u && !prior && ['领用', '入库', '期初', '盘盈', '盘亏', '状态核实'].includes(kind)
      const receipt = ['入库', '期初', '盘盈', '故障交回', '原件修回', '厂家换新'].includes(kind)
      dialogContent.querySelector('[data-post-fields]').innerHTML =
        ((bulk || batchReceipt) && !reverse
          ? field('数量', '<input name="qty" type="number" min="1" max="9999" value="1" required>')
          : '') +
        (unitIssue ? field('领用实物', select('issueUnit', [
          ['', '选择序列号或实物编号'], ...usable.map(item => [item.id, (item.serial || '序列号待补') + ' · ' + short(item.id)])
        ])) : '') +
        (batchReceipt ? field('序列号（选填，每行一个）',
          '<textarea name="serials" rows="3" placeholder="可从 Excel 粘贴；缺少的序列号可在入库后补录"></textarea><small data-serial-count aria-live="polite"></small>') : '') +
        (needCondition
          ? field('库存状态', select('condition', choices(kind === '领用' ? ['可用', '待核实'] : conditions)))
          : '') +
        (bulk && kind === '领用'
          ? '<label class="ops-issue-check"><input type="checkbox" required>已核实本次领用的实物可用</label>'
          : '') +
        (kind === '状态核实'
          ? field('核实后的状态', select('result', []))
          : '') +
        (m.tracked && receipt && !u && !batchReceipt
          ? field(
              '实物序列号',
              input('serial', kind === '原件修回' ? prior.original_sn || '' : '', 'text', kind === '厂家换新')
            )
          : '') +
        (['领用', '送修'].includes(kind) ? field('领用人 / 接收方', input('recipient')) : '')
      if (kind === '状态核实') {
        const source = dialogContent.querySelector('[name=condition]')
        const result = dialogContent.querySelector('[name=result]')
        const updateStates = () => {
          result.replaceChildren(...conditions.filter(state => state !== (u?.state || source?.value))
            .map(state => new Option(state, state)))
        }
        if (source) source.onchange = updateStates
        updateStates()
      }
      if (batchReceipt) {
        const updateCount = () => {
          const qty = Number(val('qty'))
          const count = receiptSerials().length
          dialogContent.querySelector('[data-serial-count]').textContent = count > qty
            ? '序列号条数超过实收数量' : '已填 ' + count + ' 个，待补 ' + (qty - count) + ' 个'
        }
        dialogContent.querySelector('[name=qty]').oninput = updateCount
        dialogContent.querySelector('[name=serials]').oninput = updateCount
        updateCount()
      }
      if (unitIssue) dialogContent.querySelector('[name=issueUnit]').required = true
      bindFormLabels(dialogContent.querySelector('[data-post-fields]'))
    }
    if (!direct) dialogContent.querySelector('[name=kind]').onchange = fields
    fields()
  }
  listen(root, async (action, id) => {
    const m = entries.find((x) => x.id === id) || entries.find((x) => x.id === expanded)
    const u = units.find((x) => x.id === id)
    if (action === 'material') {
      form(
        '新增库存物料',
        field('名称 / 规格', input('name')) +
          field('单位', input('measure')) +
          field(
            '管理方式',
            select('mode', [
              ['quantity', '按数量'],
              ['serial', '按单件序列号']
            ])
          ) +
          field('备注', input('note', '', 'text', false)),
        () =>
          api('materials', {
            name: val('name'),
            measure: val('measure'),
            tracked: val('mode') === 'serial',
            note: val('note')
          }),
        refresh
      )
    } else if (action === 'metadata') {
      form(
        '核实单件资料',
        field('序列号', input('serial', u.serial, 'text', false)) +
          field('维保方', input('vendor', u.vendor, 'text', false)) +
          field('维保到期日', input('end', u.warranty_end, 'date', false)),
        () =>
          api(
            'units/' + u.id,
            {
              serial: val('serial'),
              vendor: val('vendor'),
              warranty_end: val('end') || null,
              revision: u.revision
            },
            'PUT'
          ),
        refresh
      )
    } else if (action === 'count') {
      countForm(m)
    } else if (action === 'receive' || action === 'issue') {
      await postForm(m, null, null, false, action === 'receive' ? '入库' : '领用')
    } else if (action === 'unit-post' || action === 'post') {
      await postForm(m, action === 'unit-post' ? u : null)
    } else if (action === 'trace' || action === 'return-unit') {
      const items = await allPages('movements?unit=' + u.id)
      if (!root.isConnected) return
      if (action === 'return-unit') {
        const prior = items.find((f) => f.kind === '送修' && !items.some((r) => r.reversal_of === f.id))
        if (!prior) throw Error('没有对应送修单')
        await postForm(m, null, prior)
      } else
        openDialog('单件流转记录', m.name + ' · ' + (u.serial || short(u.id)), movementTable(items), null, {
          readOnly: true,
          wide: true
        })
    } else if (action === 'movement') {
      const f = logs.find((x) => x.id === id)
      const canReverse = manager && f.kind !== '冲销'
      const dlg = openDialog(
        '库存单据',
        f.id,
        movementTable([f]) +
          table(
            ['项目', '记录'],
            [
              ['状态变动', f.source + ' → ' + f.destination],
              ['原件 SN', f.original_sn],
              ['返还件 SN', f.returned_sn],
              ['原业务单号', f.original_id],
              ['关联报修', f.ticket_id]
            ]
              .filter((x) => x[1])
              .map((x) => row(x.map(e)))
          ) +
          (canReverse ? btn('reverse', '撤销这条记录') : ''),
        null,
        { readOnly: true, wide: true }
      )
      if (canReverse)
        dialogContent.querySelector('[data-action=reverse]').onclick = async () => {
          await dlg.close()
          const material = { id: f.material_id, name: f.material_name, tracked: !!f.unit_id }
          await postForm(material, null, f, true).catch((err) => toast(err.message, true))
        }
    } else {
      if (action === 'page') offset = Number(id)
      if (action === 'unit-page') unitOffset = Number(id)
      if (action === 'log-page') logOffset = Number(id)
      if (action === 'expand') {
        expanded = expanded === id ? '' : id
        unitOffset = 0
      }
      if (action === 'ledger' || action === 'material-log') {
        logMode = true
        logOffset = 0
        logMaterial = action === 'material-log' ? m : null
      }
      if (action === 'back') logMode = false
      await refresh()
    }
  })
  await refresh()
}
