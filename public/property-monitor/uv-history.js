;(() => {
  'use strict'
  const $ = (id) => document.getElementById(id)
  const dialog = $('uvHistoryDialog')
  let range = 'week',
    result = null,
    requestId = 0,
    selected = -1
  let access = new URLSearchParams(location.hash.slice(1)).get('access')
  try {
    access = sessionStorage.getItem('property-display-access') || access
  } catch {}
  if (!/^[a-f0-9]{64}$/.test(access || '')) access = null
  const timestamp = (at) =>
    new Date(at).toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  let chart = null
  const ns = 'http://www.w3.org/2000/svg'
  function svgElement(name, attrs, text) {
    const el = document.createElementNS(ns, name)
    for (const [key, value] of Object.entries(attrs))
      el.setAttribute(key, String(value))
    if (text !== undefined) el.textContent = text
    $('uvHistoryChart').append(el)
    return el
  }
  function showPoint(index) {
    if (!chart?.points.length) return
    selected = Math.max(0, Math.min(index, chart.points.length - 1))
    const p = chart.points[selected],
      tip = $('uvChartTooltip')
    tip.textContent =
      'UV ' + p.uv_index.toFixed(1) + ' · ' + timestamp(p.observed_at)
    tip.style.left =
      Math.max(
        3,
        Math.min(70, (chart.x(Date.parse(p.observed_at)) / chart.width) * 100),
      ) + '%'
    tip.style.top = '12px'
    tip.hidden = false
  }
  function draw() {
    const svg = $('uvHistoryChart'),
      wrap = $('uvChartWrap')
    svg.replaceChildren()
    $('uvChartTooltip').hidden = true
    const width = Math.max(320, wrap.clientWidth || 1100),
      height = Math.max(220, wrap.clientHeight || 400)
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    const points = result?.points || []
    svg.setAttribute(
      'aria-label',
      'UV history: ' +
        points.length +
        ' actual peak observation' +
        (points.length === 1 ? '' : 's') +
        '. Use left and right arrows to inspect recorded values.',
    )
    const now = Date.now(),
      period = range === 'week' ? 7 : range === 'month' ? 30 : 365
    const start =
      range === 'all' && points.length
        ? Math.min(
            Date.parse(result.archive_started_at),
            Date.parse(points[0].observed_at),
          )
        : now - period * 86400000
    const left = 55,
      right = width - 22,
      top = 25,
      bottom = height - 46
    const x = (at) =>
      left + ((at - start) / Math.max(1, now - start)) * (right - left)
    const maximum = Math.max(
      1,
      Math.ceil(Math.max(0, ...points.map((p) => p.uv_index))),
    )
    const y = (value) => bottom - (value / maximum) * (bottom - top)
    chart = { points, width, x }
    for (let i = 0; i <= 4; i++) {
      const value = (maximum * i) / 4,
        atY = y(value)
      svgElement('line', {
        x1: left,
        x2: right,
        y1: atY,
        y2: atY,
        stroke: '#d8e1d1',
        'stroke-width': 1,
      })
      svgElement(
        'text',
        {
          x: left - 10,
          y: atY + 5,
          'text-anchor': 'end',
          fill: '#52634d',
          'font-size': 17,
        },
        value.toFixed(value < 3 ? 1 : 0),
      )
    }
    const tickCount = width < 550 ? 3 : 5
    const labels = [],
      seenLabels = new Set()
    for (let i = 0; i < tickCount; i++) {
      const at = start + ((now - start) * i) / (tickCount - 1)
      const label = new Date(at).toLocaleDateString([], {
        month: 'short',
        ...(range === 'all' || range === 'year'
          ? { year: 'numeric' }
          : { day: 'numeric' }),
      })
      if (!seenLabels.has(label)) {
        seenLabels.add(label)
        labels.push({ at, label, index: i })
      }
    }
    for (const { at, label, index } of labels) {
      svgElement(
        'text',
        {
          class: 'uv-axis-label',
          x: labels.length === 1 ? (left + right) / 2 : x(at),
          y: height - 14,
          'text-anchor':
            labels.length === 1
              ? 'middle'
              : index === 0
                ? 'start'
                : index === tickCount - 1
                  ? 'end'
                  : 'middle',
          fill: '#52634d',
          'font-size': 17,
        },
        label,
      )
    }
    const barWidth = Math.max(
      2,
      Math.min(18, ((right - left) / Math.max(12, points.length)) * 0.7),
    )
    for (const point of points) {
      const pointX = Math.max(
        left,
        Math.min(right, x(Date.parse(point.observed_at))),
      )
      const rect = svgElement('rect', {
        x: pointX - barWidth / 2,
        y: y(point.uv_index),
        width: barWidth,
        height: Math.max(2, bottom - y(point.uv_index)),
        rx: 1,
        fill: '#71915f',
      })
      const title = document.createElementNS(ns, 'title')
      title.textContent =
        'UV ' + point.uv_index.toFixed(1) + ' · ' + timestamp(point.observed_at)
      rect.append(title)
    }
  }
  async function load(nextRange) {
    range = nextRange
    const id = ++requestId
    result = null
    selected = -1
    document.querySelectorAll('[data-uv-range]').forEach((button) => {
      const active = button.dataset.uvRange === range
      button.classList.toggle('selected', active)
      button.setAttribute('aria-pressed', String(active))
    })
    $('uvHistoryStatus').textContent = 'Loading recorded UV observations…'
    $('uvHistoryResolution').textContent =
      range === 'year'
        ? 'Daily peaks'
        : range === 'all'
          ? 'Monthly peaks'
          : 'Hourly peaks'
    draw()
    try {
      if (!access) throw Error('Missing display access')
      const response = await fetch(
        '/api/devices/property-display?view=uv-history&range=' + range,
        { cache: 'no-store', headers: { Authorization: 'Bearer ' + access } },
      )
      if (!response.ok) throw Error('UV history unavailable')
      const data = await response.json()
      if (id !== requestId) return
      if (
        data.range !== range ||
        !Array.isArray(data.points) ||
        data.points.some(
          (p) =>
            !Number.isFinite(Date.parse(p.observed_at)) ||
            typeof p.uv_index !== 'number' ||
            !Number.isFinite(p.uv_index) ||
            p.uv_index < 0 ||
            p.uv_index > 30,
        )
      )
        throw Error('Invalid UV history')
      result = data
      $('uvHistoryStatus').textContent = data.points.length
        ? data.points.length +
          ' actual peak observation' +
          (data.points.length === 1 ? '' : 's') +
          ' · UV index'
        : 'No UV observations recorded in this period yet.'
      $('uvArchiveNote').textContent =
        (data.archive_started_at
          ? 'Archive began ' + timestamp(data.archive_started_at) + '. '
          : '') +
        'Only actual recorded peaks are shown; missing periods stay empty. Daily and monthly groups use Mountain Time.'
      draw()
    } catch {
      if (id !== requestId) return
      $('uvHistoryStatus').textContent =
        'UV history is unavailable. Select a range to try again.'
      $('uvHistoryChart').setAttribute('aria-label', 'UV history unavailable')
    }
  }
  $('openUvHistory').addEventListener('click', () => {
    dialog.showModal()
    load(range)
  })
  $('closeUvHistory').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => {
    ++requestId
    $('openUvHistory').focus()
  })
  document
    .querySelectorAll('[data-uv-range]')
    .forEach((button) =>
      button.addEventListener('click', () => load(button.dataset.uvRange)),
    )
  $('uvHistoryChart').addEventListener('pointermove', (event) => {
    if (!chart?.points.length) return
    const bounds = event.currentTarget.getBoundingClientRect(),
      atX = ((event.clientX - bounds.left) / bounds.width) * chart.width
    let nearest = 0,
      distance = Infinity
    chart.points.forEach((p, i) => {
      const d = Math.abs(chart.x(Date.parse(p.observed_at)) - atX)
      if (d < distance) {
        nearest = i
        distance = d
      }
    })
    showPoint(nearest)
  })
  $('uvHistoryChart').addEventListener('pointerleave', () => {
    $('uvChartTooltip').hidden = true
  })
  $('uvHistoryChart').addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    showPoint(selected + (event.key === 'ArrowRight' ? 1 : -1))
  })
  addEventListener('resize', () => {
    if (dialog.open) draw()
  })
})()
