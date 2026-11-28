import { movementLabel } from './movement-label.js'
export async function makeRepairPdf(ticket, status, movements) {
  const w = 595,
    h = 842,
    left = 44,
    right = w - left,
    bottom = h - 56
  const navy = '#173449',
    blue = '#235f91',
    gray = '#4f6575',
    rule = '#cfdae2'
  const font = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif'
  const canvas = document.createElement('canvas')
  canvas.width = w * 3
  canvas.height = h * 3
  const ctx = canvas.getContext('2d')
  ctx.scale(3, 3)
  const pages = []
  let y, textRuns
  function style(size, color, weight) {
    ctx.font = weight + ' ' + size + 'px ' + font
    ctx.fillStyle = color
    ctx.textBaseline = 'top'
  }
  function text(str, x, top, size = 10, color = navy, weight = 400) {
    style(size, color, weight)
    const value = String(str)
    ctx.fillText(value, x, top)
    if (value.trim()) textRuns.push({ value, x, top, size, width: ctx.measureText(value).width })
  }
  function rect(x, top, width, height, color) {
    ctx.fillStyle = color
    ctx.fillRect(x, top, width, height)
  }
  function start() {
    textRuns = []
    rect(0, 0, w, h, 'white')
    text(ticket.location, left, 24, 9, gray)
    text(ticket.id.slice(0, 8) + '   ·   机房运维', right - 108, 24, 9, gray)
    rect(left, 43, right - left, 1, rule)
    rect(left, bottom + 14, right - left, 1, rule)
    text('报修记录', left, bottom + 22, 9, gray)
    text('第 ' + (pages.length + 1) + ' 页', right - 40, bottom + 22, 9, gray)
    y = 59
  }
  async function finishPage() {
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.94))
    if (!jpeg) throw Error('无法生成页面图像')
    pages.push({ image: new Uint8Array(await jpeg.arrayBuffer()), textRuns })
  }
  async function ensure(height) {
    if (y + height <= bottom) return
    await finishPage()
    start()
  }
  function wrap(value, width, size, weight = 400) {
    style(size, navy, weight)
    const lines = []
    for (const paragraph of String(value).split(/\r?\n/)) {
      let line = ''
      for (const ch of paragraph) {
        if (line && ctx.measureText(line + ch).width > width) {
          const tail = Array.from(line)
          const carry = tail.length > 1 && /^[，。！？、；：）】》]$/.test(ch) ? tail.pop() : ''
          lines.push(tail.join(''))
          line = carry
        }
        line += ch
      }
      lines.push(line)
    }
    return lines
  }
  async function paragraph(value, x = left, size = 11, color = navy, weight = 400) {
    for (const line of wrap(value, right - x, size, weight)) {
      await ensure(size + 6)
      text(line, x, y, size, color, weight)
      y += size + 6
    }
  }
  async function section(title) {
    await ensure(72)
    y += 10
    rect(left, y, 3, 15, blue)
    text(title, left + 10, y - 1, 14, navy, 650)
    y += 24
  }
  async function pictureRows(log, index) {
    const result = []
    const step = String(index + 1).padStart(2, '0')
    const gap = 10,
      innerWidth = right - left - 16
    for (let first = 0; first < log.imgs.length; first += 2) {
      const pair = log.imgs.slice(first, first + 2)
      const cellWidth = pair.length === 2 ? (innerWidth - gap) / 2 : innerWidth
      const cells = await Promise.all(
        pair.map(async (image, column) => {
          const img = new Image()
          img.src = image.src
          await img.decode()
          const scale = Math.min(cellWidth / img.width, (pair.length === 2 ? 165 : 250) / img.height, 1)
          const caption =
            '图 ' + step + '-' + (first + column + 1) + '　·　' + log.type + '　·　' + image.name
          return {
            img,
            x: left + 8 + column * (cellWidth + gap),
            width: img.width * scale,
            height: img.height * scale,
            lines: wrap(caption, cellWidth, 9, 600)
          }
        })
      )
      const captionHeight = Math.max(...cells.map((cell) => cell.lines.length)) * 13
      const height = captionHeight + Math.max(...cells.map((cell) => cell.height)) + 16
      result.push({ cells, captionHeight, height })
    }
    return result
  }
  async function rows(headers, widths, values, stepLogs) {
    const lineHeight = 13,
      pad = 4
    function cellLines(cells, header = false) {
      return cells.map((v, i) => wrap(v, widths[i] - 2 * pad, 9, header ? 600 : 400))
    }
    function count(lines) {
      return Math.max(...lines.map((cell) => cell.length))
    }
    function draw(lines, height, header, shaded) {
      const fill = header ? '#e0edf4' : shaded ? '#f7f9fb' : 'white'
      rect(left, y, right - left, height, fill)
      let x = left
      lines.forEach((cell, i) => {
        rect(x, y, 0.65, height, rule)
        cell.forEach((v, j) =>
          text(v, x + pad, y + pad + j * lineHeight, 9, header ? blue : navy, header ? 600 : 400)
        )
        x += widths[i]
      })
      rect(right - 0.65, y, 0.65, height, rule)
      rect(left, y, right - left, 0.65, rule)
      y += height
      rect(left, y - 0.65, right - left, 0.65, rule)
    }
    const head = cellLines(headers, true),
      headHeight = count(head) * lineHeight + 2 * pad
    await ensure(headHeight + lineHeight + 2 * pad)
    draw(head, headHeight, true, false)
    async function continueTable() {
      await finishPage()
      start()
      draw(head, headHeight, true, false)
    }
    for (const [index, value] of values.entries()) {
      const cells = cellLines(value),
        total = count(cells)
      const rowHeight = total * lineHeight + 2 * pad
      const pictures = stepLogs ? await pictureRows(stepLogs[index], index) : []
      const freshHeight = bottom - 59 - headHeight
      const groupHeight = pictures.reduce((height, pair) => height + pair.height, rowHeight)
      const firstPairHeight = rowHeight + (pictures[0]?.height || 0)
      const minimum = [groupHeight, firstPairHeight, rowHeight].find((height) => height <= freshHeight) ?? 0
      if (y + minimum > bottom) await continueTable()
      let offset = 0
      while (offset < total) {
        const capacity = Math.floor((bottom - y - 2 * pad) / lineHeight)
        if (capacity < 1) {
          await continueTable()
          continue
        }
        const fits = Math.min(capacity, total - offset)
        const slice = cells.map((cell) => cell.slice(offset, offset + fits))
        if (stepLogs && offset && !slice[0].length) slice[0] = [String(index + 1).padStart(2, '0') + '（续）']
        draw(slice, fits * lineHeight + 2 * pad, false, index % 2 === 1)
        offset += fits
      }
      for (const pair of pictures) {
        if (y + pair.height > bottom) await continueTable()
        const top = y
        for (const cell of pair.cells) {
          cell.lines.forEach((line, i) => text(line, cell.x, top + 5 + i * 13, 9, blue, 600))
          ctx.drawImage(cell.img, cell.x, top + 7 + pair.captionHeight, cell.width, cell.height)
        }
        y += pair.height
        rect(left, top, 0.65, y - top, rule)
        rect(right - 0.65, top, 0.65, y - top, rule)
        rect(left, y - 0.65, right - left, 0.65, rule)
      }
    }
  }

  start()
  await paragraph('设备报修记录表', left, 20, navy, 700)
  await paragraph(ticket.title, left, 12, gray)
  y += 6
  await rows(
    ['报修编号', '节点', '当前状态', '报修件数', '导出时间'],
    [87, 69, 77, 93, 181],
    [
      [
        ticket.id,
        ticket.node,
        status,
        ticket.selected.length ? ticket.selected.length + ' 件' : '待关联',
        new Date().toLocaleString('zh-CN')
      ]
    ]
  )
  y += 5
  await paragraph('下一步　' + ticket.next, left, 10, blue, 600)

  await section('报修部件  ·  ' + ticket.node)
  if (!ticket.selected.length) await paragraph('按节点报修，部件待关联。', left, 10, gray)
  else
    await rows(
      ['在机部件（报修时配置）'],
      [507],
      ticket.selected.map((p) => [p])
    )

  const steps = ticket.logs.map((log, index) => {
    const step = String(index + 1).padStart(2, '0')
    let body = log.body,
      eventTime = log.performed,
      action = '操作'
    const found = log.kind === '新建报修' && /^发现时间[　 ]+([^\n]+)\n/.exec(body)
    if (found) {
      eventTime = found[1]
      action = '发现'
      body = body.slice(found[0].length)
    }
    const recorded = new Date(log.at)
    const date = recorded.toLocaleDateString('sv-SE')
    const time = recorded.toLocaleTimeString('zh-CN', { hour12: false })
    let times = date + '\n登记 ' + (time || '')
    if (eventTime) {
      const [day, clock] = eventTime.replace('T', ' ').split(' ')
      const sameDay = date === day
      times = day + '\n' + action + ' ' + clock + '\n' + (sameDay ? '' : date + '\n') + '登记 ' + (time || '')
    }
    const references = log.imgs.map((_, i) => '图 ' + step + '-' + (i + 1))
    return [step + '  ' + log.type, times, log.operator, body, references.join('\n') || '—']
  })
  await section('处理步骤')
  await rows(['步骤', '时间', '操作人', '操作内容与结果', '截图'], [62, 81, 56, 260, 48], steps, ticket.logs)

  if (movements.length) {
    await section('关联库存流水')
    await rows(
      ['物料', '业务', '数量', '经办人', '去向 / 说明'],
      [126, 68, 50, 72, 191],
      movements.map((f) => [
        f.material_name,
        movementLabel(f.kind),
        f.qty + ' ' + f.measure,
        f.actor,
        [f.recipient, f.note].filter(Boolean).join(' · ')
      ])
    )
  }
  await finishPage()
  return packPdfSheets(pages, canvas.width, canvas.height)
}

// PDF image streams retain the original JPEG bytes. xref offsets are in bytes.
function packPdfSheets(pages, width, height) {
  const chunks = [],
    offsets = [0],
    encoder = new TextEncoder()
  let length = 0
  function write(bytes) {
    if (typeof bytes === 'string') bytes = encoder.encode(bytes)
    chunks.push(bytes)
    length += bytes.byteLength
  }
  function object(id, body, stream) {
    offsets[id] = length
    write(id + ' 0 obj\n' + body)
    if (stream) {
      write('\nstream\n')
      write(stream)
      write('\nendstream')
    }
    write('\nendobj\n')
  }
  function selectableLine(run) {
    // ActualText keeps the Unicode source alongside the rendered line. A hidden
    // Helvetica X provides its selection bounds, irrespective of system fonts.
    let hex = 'feff'
    for (let i = 0; i < run.value.length; i++) hex += run.value.charCodeAt(i).toString(16).padStart(4, '0')
    const dx = (run.width / 0.667).toFixed(3)
    const baseline = (842 - run.top - run.size * 0.85).toFixed(2)
    return (
      '/Span << /ActualText <' +
      hex +
      '> >> BDC BT /Text 1 Tf 3 Tr ' +
      dx +
      ' 0 0 ' +
      run.size +
      ' ' +
      run.x +
      ' ' +
      baseline +
      ' Tm (X) Tj ET EMC'
    )
  }
  write('%PDF-1.4\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(
    2,
    '<< /Type /Pages /Count ' +
      pages.length +
      ' /Kids [' +
      pages.map((_, i) => 4 + i * 3 + ' 0 R').join(' ') +
      '] >>'
  )
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach(({ image, textRuns }, i) => {
    const id = 4 + i * 3
    object(
      id,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /Text 3 0 R >> /XObject << /Sheet ' +
        (id + 1) +
        ' 0 R >> >> /Contents ' +
        (id + 2) +
        ' 0 R >>'
    )
    object(
      id + 1,
      '<< /Type /XObject /Subtype /Image /Width ' +
        width +
        ' /Height ' +
        height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
        image.length +
        ' >>',
      image
    )
    const paint = encoder.encode(
      'q 595 0 0 842 0 0 cm /Sheet Do Q\n' + textRuns.map(selectableLine).join('\n')
    )
    object(id + 2, '<< /Length ' + paint.length + ' >>', paint)
  })
  const xref = length
  write('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n')
  offsets.slice(1).forEach((x) => write(String(x).padStart(10, '0') + ' 00000 n \n'))
  write('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')
  return new Blob(chunks, { type: 'application/pdf' })
}
