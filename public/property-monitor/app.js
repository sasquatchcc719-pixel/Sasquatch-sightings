;(() => {
  'use strict'
  const $ = (id) => document.getElementById(id)
  let access = new URLSearchParams(location.hash.slice(1)).get('access')
  try {
    if (access && /^[a-f0-9]{64}$/.test(access)) {
      sessionStorage.setItem('property-display-access', access)
      history.replaceState(null, '', location.pathname)
    } else access = sessionStorage.getItem('property-display-access')
  } catch {} // A restricted Show browser can keep the scoped credential in its fragment.
  if (!/^[a-f0-9]{64}$/.test(access || '')) access = null
  function fitDisplay() {
    document.body.style.zoom = ''
    if (innerWidth >= 900 && innerWidth > innerHeight) {
      const height = document
        .querySelector('.shell')
        .getBoundingClientRect().height
      if (height > innerHeight - 8)
        document.body.style.zoom = String((innerHeight - 8) / height)
    }
    renderChart()
  }
  requestAnimationFrame(fitDisplay)
  let fitTimer
  addEventListener('resize', () => {
    clearTimeout(fitTimer)
    fitTimer = setTimeout(fitDisplay, 100)
  })
  let historyFetched = 0
  let chartHours = 24,
    chartHistory = []
  let archiveHistory = [],
    archiveKey = '',
    archiveLoading = false,
    archiveFailed = false,
    archiveFetched = 0,
    archiveRequestId = 0,
    archiveSampleMinutes = 1,
    batteryHistoryMetric = 'soc_pct'
  const isArchiveMetric = () =>
    chartMetric === 'uv' || chartMetric === 'battery'
  const requestedWeatherHours = () =>
    !isArchiveMetric() && range > 24 ? range : 24
  const requestedArchiveKey = () => chartMetric + ':' + range
  let screenLock = null
  async function keepOpen(expand = false) {
    if (expand && document.documentElement.requestFullscreen) {
      try {
        await document.documentElement.requestFullscreen()
      } catch {}
    }
    if (navigator.wakeLock && document.visibilityState === 'visible') {
      try {
        if (!screenLock || screenLock.released)
          screenLock = await navigator.wakeLock.request('screen')
        $('keepOpen').textContent = document.fullscreenElement
          ? 'Screen kept awake'
          : 'Full screen · screen awake'
        screenLock.addEventListener('release', () => {
          $('keepOpen').textContent = 'Keep dashboard open'
        })
      } catch {
        $('keepOpen').textContent = 'Keep dashboard open'
      }
    }
  }
  $('keepOpen').addEventListener('click', () => keepOpen(true))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') keepOpen()
  })
  keepOpen()

  const number = (value) => typeof value === 'number' && Number.isFinite(value)
  const text = (id, value) => {
    if ($(id).textContent !== String(value)) $(id).textContent = value
  }
  const preference = (key) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }
  const save = (key, value) => {
    try {
      localStorage.setItem(key, value)
    } catch {}
  }
  let unit = preference('sasquatch-units') === 'metric' ? 'metric' : 'us'
  let motion = preference('sasquatch-motion')
  const explicitMotion = motion !== null
  motion =
    motion === null
      ? !matchMedia('(prefers-reduced-motion: reduce)').matches
      : motion === 'true'
  let payload = null,
    fetchFailed = false,
    inFlight = false,
    preview = false,
    previewTimer
  let chartMetric = 'temperature',
    range = 6,
    chartSignature = '',
    chartPoints = [],
    hoverIndex = -1,
    chartWidth = 760
  let windAngle = null
  const timeLabel = (epoch) =>
    new Date(epoch * 1000).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })
  const dateLabel = (epoch) =>
    new Date(epoch * 1000).toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
    })
  const historyLabel = (epoch) =>
    (range > 24 ? dateLabel(epoch) + ' ' : '') + timeLabel(epoch)
  const temp = (c) => (number(c) ? (unit === 'us' ? c * 1.8 + 32 : c) : null)
  const speed = (mps) =>
    number(mps) ? mps * (unit === 'us' ? 2.236936 : 3.6) : null
  const rain = (mm) => (number(mm) ? mm / (unit === 'us' ? 25.4 : 1) : null)
  const tUnit = () => (unit === 'us' ? '°F' : '°C')
  const wUnit = () => (unit === 'us' ? 'mph' : 'km/h')
  const rUnit = () => (unit === 'us' ? 'in' : 'mm')
  const format = (v, decimals = 1) => (number(v) ? v.toFixed(decimals) : '—')
  const temperatureText = (c) => (number(c) ? format(temp(c)) + tUnit() : '—')
  const cardinal = (degrees) =>
    number(degrees)
      ? [
          'N',
          'NNE',
          'NE',
          'ENE',
          'E',
          'ESE',
          'SE',
          'SSE',
          'S',
          'SSW',
          'SW',
          'WSW',
          'W',
          'WNW',
          'NW',
          'NNW',
        ][Math.round(degrees / 22.5) % 16]
      : '—'

  function setMotion() {
    document.body.classList.toggle('motion-off', !motion)
    if (explicitMotion || preference('sasquatch-motion') !== null)
      document.body.classList.add('motion-explicit')
    $('motionToggle').setAttribute('aria-pressed', String(motion))
    $('motionToggle').setAttribute(
      'aria-label',
      motion ? 'Pause animations' : 'Enable animations',
    )
    $('motionToggle').title = motion ? 'Pause animations' : 'Enable animations'
    $('motionToggle').innerHTML = motion
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 12 8-12 8Z"/></svg>'
  }

  function currentAge() {
    if (!payload || !number(payload.current.upload_age_s)) return null
    return Math.max(
      0,
      payload.current.upload_age_s + Date.now() / 1000 - payload.server_time,
    )
  }

  function freshness() {
    const c = payload?.current
    const age = currentAge()
    return Boolean(
      c?.transport_ok &&
      !fetchFailed &&
      c.weather_uploads > 0 &&
      age !== null &&
      age <= 180,
    )
  }

  function updateClock() {
    const now = new Date()
    text(
      'dateLine',
      now
        .toLocaleDateString([], {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        })
        .toUpperCase() +
        '  /  ' +
        now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    )
    const age = currentAge(),
      fresh = freshness(),
      waiting = !payload?.current?.weather_uploads
    const phrase = fresh
      ? 'Live · ' + Math.floor(age) + 's ago'
      : waiting && !fetchFailed
        ? 'Waiting for station'
        : 'Readings offline'
    $('liveStatus').lastElementChild.textContent = phrase
    document.body.classList.toggle('stale', !fresh)
    const banner = $('connectionBanner')
    banner.hidden = fresh
    banner.textContent = !access
      ? 'Open this dashboard from your Property Monitor card.'
      : waiting
        ? payload?.current?.office_receiver_ready
          ? 'Office receiver ready. Waiting for weather from the shed radio.'
          : 'Waiting for the station’s first upload. Real readings will appear here when it reports.'
        : 'The station connection is stale. These are the last known readings; animations are paused.'
    text(
      'lastUpdate',
      age === null
        ? 'Waiting for the first reading'
        : (fresh ? 'Last observation · ' : 'Last known observation · ') +
            timeLabel(Date.now() / 1000 - age),
    )
    return fresh
  }

  function renderBatteryBank() {
    const bank = payload?.battery_bank
    const bankAge = Date.now() - Date.parse(bank?.observedAt || '')
    const bankFresh = Boolean(
      bank?.fresh &&
      !fetchFailed &&
      bank.source_kind === 'ess_host_bank_bms' &&
      bank.individual_packs === false &&
      number(bank.soc_pct) &&
      bank.soc_pct >= 0 &&
      bank.soc_pct <= 100 &&
      bankAge >= -60000 &&
      bankAge <= 60000,
    )
    text('bankStatus', bankFresh ? 'Live' : bank ? 'Last known' : 'Waiting')
    text(
      'batteryGraphicPercent',
      bankFresh ? format(bank.soc_pct, 0) + '%' : '—',
    )
    const voltage = bank?.voltage_v
    text('inverterVoltage', number(voltage) ? format(voltage, 1) + ' V' : '—')
    text('bankTemp', temperatureText(bank?.temperature_c))
    text(
      'bankCapacity',
      number(bank?.remaining_ah) && number(bank?.full_ah)
        ? format(bank.remaining_ah, 1) + ' / ' + format(bank.full_ah, 0) + ' Ah'
        : '—',
    )
    const readout = $('batteryReadout')
    $('batteryLevelClip').setAttribute(
      'width',
      String(bankFresh ? (394 * bank.soc_pct) / 100 : 0),
    )
    readout.classList.toggle('is-stale', !bankFresh)
    if (batteryPreviewMode !== 'live') return
    // Captured ESS status0x13 bits11 confirms negative current is discharge.
    const current = bankFresh && number(bank.current_a) ? bank.current_a : null
    const direction =
      current === null || Math.abs(current) <= 0.05
        ? 'idle'
        : current < 0
          ? 'discharging'
          : 'charging'
    readout.dataset.flow = direction
    text(
      'batteryFlowLabel',
      current !== null
        ? (direction === 'charging'
            ? 'Charging'
            : direction === 'discharging'
              ? 'Discharging'
              : 'Idle') +
            ' · ' +
            format(Math.abs(current), 2) +
            ' A · BMS'
        : bank
          ? 'BMS readings offline'
          : 'Waiting for BMS readings',
    )
    $('batteryFlowLabel').classList.remove('is-preview')
  }

  function render() {
    const c = payload?.current || {},
      w = c.weather || {}
    const fresh = updateClock()
    renderBatteryBank()
    for (const [key, prefix] of [
      ['boxTruck', 'boxTruck'],
      ['van', 'van'],
    ]) {
      const v = payload?.vehicles?.[key]
      const vehicleAge = Date.now() - Date.parse(v?.receivedAt || '')
      const vehicleFresh = Boolean(
        v?.fresh &&
        !fetchFailed &&
        vehicleAge >= -60000 &&
        vehicleAge <= 300000,
      )
      text(
        prefix + 'Temp',
        number(v?.temperatureF)
          ? temperatureText((v.temperatureF - 32) / 1.8)
          : '—',
      )
      text(
        prefix + 'Status',
        vehicleFresh
          ? v.updatedLabel
          : number(v?.temperatureF)
            ? 'Last known'
            : v?.updatedLabel || 'Waiting',
      )
      text(prefix + 'Alarm', vehicleFresh && v?.alarmActive ? v.alarmLabel : '')
      $(prefix + 'Temp')
        .closest('.vehicle-card')
        .classList.toggle('is-alarm', Boolean(vehicleFresh && v?.alarmActive))
      $(prefix + 'Temp')
        .closest('.vehicle-card')
        .classList.toggle('is-stale', !vehicleFresh)
    }

    document.querySelectorAll('[data-unit]').forEach((button) => {
      const selected = button.dataset.unit === unit
      button.classList.toggle('selected', selected)
      button.setAttribute('aria-pressed', String(selected))
    })
    text('outdoorTemp', format(temp(w.outdoor_temperature_c), 0))
    text('heroUnit', tUnit())
    text('gatewayTemp', temperatureText(w.gateway_temperature_c))
    text(
      'gatewayHumidity',
      number(w.gateway_humidity_pct)
        ? format(w.gateway_humidity_pct, 0) + '%'
        : '—',
    )
    text(
      'boardTemp',
      c.air_sensor_ok ? temperatureText(c.shed_temperature_c) : '—',
    )
    text('windValue', format(speed(w.wind_speed_mps)))
    text('windUnit', wUnit())
    text('windGust', format(speed(w.wind_gust_mps)))
    text('gustUnit', wUnit())
    text(
      'windDirection',
      number(w.wind_direction_deg)
        ? cardinal(w.wind_direction_deg) +
            ' · ' +
            Math.round(w.wind_direction_deg) +
            '°'
        : 'Direction —',
    )
    text('rainValue', format(rain(w.daily_rain_mm), 2))
    text('rainUnit', rUnit() + ' today')
    text(
      'rainRate',
      'Rate ' + format(rain(w.rain_rate_mm_h), 2) + ' ' + rUnit() + '/h',
    )
    text(
      'hourRain',
      number(w.hourly_rain_mm)
        ? format(rain(w.hourly_rain_mm), 2) + ' ' + rUnit()
        : '—',
    )
    text('humidityValue', format(w.outdoor_humidity_pct, 0))
    text(
      'humidityNote',
      number(w.outdoor_humidity_pct) ? 'Live reading' : 'Waiting for a reading',
    )
    text(
      'solarValue',
      format(w.solar_radiation_w_m2, w.solar_radiation_w_m2 >= 10 ? 0 : 1),
    )
    text('uvValue', format(w.uv_index, 0))
    text(
      'pressureValue',
      format(
        number(w.absolute_pressure_hpa)
          ? w.absolute_pressure_hpa / (unit === 'us' ? 33.8638867 : 1)
          : null,
        unit === 'us' ? 2 : 1,
      ),
    )
    text('pressureUnit', unit === 'us' ? 'inHg' : 'hPa')
    const officeReady = c.office_receiver_ready && !fetchFailed
    text(
      'houseLinkStatus',
      payload?.house_link_connected && !fetchFailed
        ? 'Receiving shed data'
        : officeReady
          ? 'Receiver ready · waiting for shed'
          : 'Not connected',
    )
    text(
      'stationStatus',
      fresh
        ? c.transport_kind === 'lora'
          ? 'Receiving weather over LoRa'
          : 'Weather link connected · uploads every 8 seconds'
        : officeReady
          ? 'Office receiver ready · waiting for shed radio'
          : c.transport_ok
            ? 'Receiver connected · waiting for weather'
            : 'Checking the weather link',
    )
    $('stationDot').style.background = fresh ? '#759674' : '#bdad8a'

    const calm = number(w.wind_speed_mps) && w.wind_speed_mps < 0.2
    text(
      'windState',
      number(w.wind_speed_mps) ? (calm ? 'Calm' : 'Moving air') : 'Waiting',
    )
    text(
      'rainState',
      number(w.rain_rate_mm_h)
        ? w.rain_rate_mm_h > 0
          ? 'Raining'
          : 'Dry at sensor'
        : 'Waiting',
    )
    text(
      'solarState',
      number(w.solar_radiation_w_m2)
        ? w.solar_radiation_w_m2 > 200
          ? 'Bright light'
          : w.solar_radiation_w_m2 > 10
            ? 'Daylight'
            : 'Low light'
        : 'Waiting',
    )
    text(
      'conditions',
      !number(w.outdoor_temperature_c)
        ? 'Waiting for sensor data…'
        : w.rain_rate_mm_h > 0
          ? 'Rain at the sensor.'
          : calm
            ? 'Calm wind'
            : cardinal(w.wind_direction_deg) + ' wind at the sensor.',
    )

    const localMidnight = new Date()
    localMidnight.setHours(0, 0, 0, 0)
    const observed = (payload?.history || []).filter(
      (point) =>
        point.at >= localMidnight.getTime() / 1000 &&
        number(point.outdoor_temperature_c),
    )
    const temps = observed.map((point) => temp(point.outdoor_temperature_c))
    text('highTemp', temps.length ? format(Math.max(...temps), 0) + '°' : '—')
    text('lowTemp', temps.length ? format(Math.min(...temps), 0) + '°' : '—')
    text(
      'observedSince',
      observed.length
        ? 'Observed since ' + timeLabel(observed[0].at) + ' today'
        : 'Real observations will build here.',
    )

    if (number(w.wind_direction_deg)) {
      const old = windAngle === null ? w.wind_direction_deg : windAngle
      windAngle =
        old + (((((w.wind_direction_deg - old) % 360) + 540) % 360) - 180)
      $('windArrow').style.transform = `rotate(${windAngle}deg)`
    }
    $('windArrow').style.opacity = number(w.wind_direction_deg) ? 1 : 0.25
    const vizWind = preview ? 5 : w.wind_speed_mps
    const vizRain = preview ? 3 : w.rain_rate_mm_h
    const vizSolar = preview ? 600 : w.solar_radiation_w_m2
    const moving = number(vizWind) && vizWind >= 0.2
    document.body.classList.toggle('has-wind', moving)
    document.body.classList.toggle('has-rain', number(vizRain) && vizRain > 0)
    document.body.classList.toggle(
      'has-light',
      number(vizSolar) && vizSolar > 10,
    )
    document.documentElement.style.setProperty(
      '--wind-time',
      `${Math.max(0.6, 7 / Math.max(0.2, vizWind || 0.2))}s`,
    )
    document.documentElement.style.setProperty(
      '--wind-play',
      fresh && moving ? 'running' : 'paused',
    )
    document.documentElement.style.setProperty(
      '--rain-play',
      fresh && vizRain > 0 ? 'running' : 'paused',
    )
    document.documentElement.style.setProperty(
      '--sun-strength',
      number(vizSolar) ? Math.max(0.13, Math.min(1, vizSolar / 650)) : 0.13,
    )
    document.documentElement.style.setProperty(
      '--wave-y',
      `${113 - (number(w.outdoor_humidity_pct) ? Math.max(0, Math.min(100, w.outdoor_humidity_pct)) : 0) * 1.03}px`,
    )
    $('pressureNeedle').style.transform =
      `rotate(${number(w.absolute_pressure_hpa) ? ((Math.max(600, Math.min(1100, w.absolute_pressure_hpa)) - 600) / 500) * 240 - 70 : 0}deg)`
    const night = new Date().getHours() < 6 || new Date().getHours() >= 18
    $('moon').toggleAttribute('hidden', !night)
    $('daySun').toggleAttribute('hidden', night)
    renderChart()
  }

  async function loadArchiveHistory(force = false) {
    const key = requestedArchiveKey()
    if (!isArchiveMetric() || (!force && archiveKey === key && !archiveFailed))
      return
    const request = ++archiveRequestId
    archiveKey = key
    archiveHistory = []
    archiveLoading = true
    archiveFailed = false
    renderChart()
    const metric = chartMetric,
      hours = range
    const uvRange = hours <= 168 ? 'week' : hours <= 720 ? 'month' : 'year'
    const abort = new AbortController(),
      timeout = setTimeout(() => abort.abort(), 7000)
    try {
      if (!access) throw Error('Missing display access')
      const response = await fetch(
        '/api/devices/property-display?view=' +
          (metric === 'uv'
            ? 'uv-history&range=' + uvRange
            : 'battery-history&hours=' + Math.max(24, hours)),
        {
          cache: 'no-store',
          signal: abort.signal,
          headers: { Authorization: 'Bearer ' + access },
        },
      )
      if (!response.ok) throw Error('History unavailable')
      const data = await response.json()
      if (request !== archiveRequestId || key !== requestedArchiveKey()) return
      if (
        !Array.isArray(data.points) ||
        (metric === 'uv'
          ? data.range !== uvRange
          : data.hours !== Math.max(24, hours)) ||
        data.points.some(
          (p) =>
            !Number.isFinite(Date.parse(p.observed_at)) ||
            (metric === 'uv'
              ? !number(p.uv_index) || p.uv_index < 0 || p.uv_index > 30
              : !number(p.soc_pct) ||
                p.soc_pct < 0 ||
                p.soc_pct > 100 ||
                !number(p.current_a) ||
                !number(p.voltage_v) ||
                !number(p.temperature_c)),
        )
      )
        throw Error('Invalid history')
      archiveHistory = data.points.map((p) => ({
        ...p,
        at: Date.parse(p.observed_at) / 1000,
      }))
      archiveSampleMinutes =
        metric === 'uv' ? (uvRange === 'year' ? 1440 : 60) : data.sample_minutes
      archiveFetched = Date.now()
    } catch {
      if (request === archiveRequestId && key === requestedArchiveKey())
        archiveFailed = true
    } finally {
      clearTimeout(timeout)
      if (request === archiveRequestId) {
        archiveLoading = false
        archiveFetched = Date.now()
        if (key !== requestedArchiveKey()) archiveKey = ''
        renderChart()
      }
    }
  }
  const chartInfo = () => {
    if (chartMetric === 'uv')
      return {
        key: 'uv_index',
        label: 'UV index',
        unit: 'UV index',
        convert: (v) => v,
        decimals: 1,
        color: '#b99a50',
      }
    if (chartMetric === 'battery')
      return {
        soc_pct: {
          key: 'soc_pct',
          label: 'Battery percentage',
          unit: '%',
          convert: (v) => v,
          decimals: 0,
          color: '#5e8d72',
        },
        current_a: {
          key: 'current_a',
          label: 'Battery current',
          unit: 'A',
          convert: (v) => v,
          decimals: 2,
          color: '#b39856',
        },
        voltage_v: {
          key: 'voltage_v',
          label: 'Battery voltage',
          unit: 'V',
          convert: (v) => v,
          decimals: 2,
          color: '#739a9c',
        },
        temperature_c: {
          key: 'temperature_c',
          label: 'BMS temperature',
          unit: tUnit(),
          convert: temp,
          decimals: 1,
          color: '#8b8f65',
        },
      }[batteryHistoryMetric]
    return chartMetric === 'temperature'
      ? {
          key: 'outdoor_temperature_c',
          label: 'Temperature',
          unit: tUnit(),
          convert: temp,
          decimals: 1,
          color: '#5e8d72',
        }
      : chartMetric === 'wind'
        ? {
            key: 'wind_speed_mps',
            label: 'Wind speed',
            unit: wUnit(),
            convert: speed,
            decimals: 1,
            color: '#739a9c',
          }
        : {
            key: 'daily_rain_mm',
            label: 'Daily rain total',
            unit: rUnit(),
            convert: rain,
            decimals: 2,
            color: '#7b9eac',
          }
  }
  function renderChart() {
    const info = chartInfo(),
      now = Date.now() / 1000
    const archive = isArchiveMetric()
    const loading = archive
      ? archiveLoading || archiveKey !== requestedArchiveKey()
      : range > 24 && chartHours !== range
    const historyFailed = archive ? archiveFailed : fetchFailed
    const points = (
      archive
        ? loading
          ? []
          : archiveHistory
        : range > 24
          ? loading
            ? []
            : chartHistory
          : payload?.history || []
    ).filter(
      (point) => point.at >= now - range * 3600 && number(point[info.key]),
    )
    const width = Math.max(320, $('chartWrap').clientWidth || 760)
    const height = Math.max(130, $('chartWrap').clientHeight || 200)
    const signature = JSON.stringify([
      points.map((p) => [p.at, p[info.key]]),
      unit,
      chartMetric,
      info.key,
      range,
      loading,
      historyFailed,
      width,
      height,
    ])
    if (signature === chartSignature) return
    chartSignature = signature
    const svg = $('historyChart')
    const from =
      range <= 24 && points.length
        ? Math.max(now - range * 3600, Math.min(points[0].at - 60, now - 900))
        : now - range * 3600
    chartWidth = width
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    const left = 84,
      right = 22,
      top = 18,
      bottom = height - 32
    const vals = points.map((point) => info.convert(point[info.key]))
    let min = vals.length ? Math.min(...vals) : 0,
      max = vals.length ? Math.max(...vals) : 1
    const pad =
      chartMetric === 'temperature'
        ? Math.max(0.8, (max - min) * 0.3)
        : Math.max(
            chartMetric === 'rain' ? (unit === 'us' ? 0.03 : 0.5) : 1,
            (max - min) * 0.3,
          )
    min =
      chartMetric === 'temperature' ||
      (chartMetric === 'battery' &&
        ['temperature_c', 'voltage_v'].includes(info.key))
        ? min - pad
        : info.key === 'current_a'
          ? Math.min(0, min - pad)
          : 0
    max += pad
    if (info.key === 'current_a') max = Math.max(0, max)
    if (info.key === 'soc_pct') {
      min = 0
      max = 100
    }
    const x = (at) =>
      left + ((at - from) / (now - from)) * (width - left - right)
    const y = (value) => bottom - ((value - min) / (max - min)) * (bottom - top)
    let markup = `<defs><linearGradient id="chartFill" x2="0" y2="1"><stop stop-color="${info.color}" stop-opacity=".15"/><stop offset="1" stop-color="${info.color}" stop-opacity="0"/></linearGradient></defs>`
    for (let i = 0; i < 4; i++) {
      const value = min + ((max - min) * i) / 3,
        yy = y(value)
      markup += `<line x1="${left}" y1="${yy}" x2="${width - right}" y2="${yy}" stroke="#e8ece1" stroke-dasharray="3 5"/><text x="${left - 10}" y="${yy + 6}" text-anchor="end" fill="#61715b" font-size="22" font-family="system-ui">${value.toFixed(info.decimals)}</text>`
    }
    for (let i = 0; i < 4; i++) {
      const at = from + ((now - from) * i) / 3
      markup += `<text x="${x(at)}" y="${height - 7}" text-anchor="${i === 0 ? 'start' : i === 3 ? 'end' : 'middle'}" fill="#61715b" font-size="22" font-family="system-ui">${range > 24 ? dateLabel(at) : timeLabel(at)}</text>`
    }
    chartPoints = points.map((point) => ({
      at: point.at,
      value: info.convert(point[info.key]),
      x: x(point.at),
      y: y(info.convert(point[info.key])),
    }))
    if (chartPoints.length) {
      const path = chartPoints
        .map(
          (point, i) =>
            `${i && (!archive || point.at - chartPoints[i - 1].at <= archiveSampleMinutes * 90) ? 'L' : 'M'}${point.x.toFixed(2)} ${point.y.toFixed(2)}`,
        )
        .join(' ')
      if (chartPoints.length > 1)
        markup +=
          (archive
            ? ''
            : `<path d="${path} L${chartPoints.at(-1).x} ${bottom} L${chartPoints[0].x} ${bottom}Z" fill="url(#chartFill)"/>`) +
          `<path d="${path}" stroke="${info.color}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
      if (archive)
        markup += chartPoints
          .map(
            (point) =>
              `<circle class="archive-point" cx="${point.x}" cy="${point.y}" r="2.5" fill="${info.color}"/>`,
          )
          .join('')
      const last = chartPoints.at(-1)
      markup += `<circle cx="${last.x}" cy="${last.y}" r="5.5" fill="${info.color}" opacity=".12"/><circle cx="${last.x}" cy="${last.y}" r="2.8" fill="${info.color}"/><line id="hoverLine" x1="0" x2="0" y1="${top}" y2="${bottom}" stroke="${info.color}" opacity="0" stroke-dasharray="3 4"/><circle id="hoverDot" r="3.5" fill="${info.color}" opacity="0"/>`
    }
    svg.innerHTML = markup
    svg.setAttribute(
      'aria-label',
      `${info.label} history: ${points.length} ${range > 24 ? 'samples' : 'actual observations'}${points.length ? '; latest ' + format(vals.at(-1), info.decimals) + ' ' + info.unit : ''}`,
    )
    svg.tabIndex = points.length ? 0 : -1
    text(
      'chartUnit',
      info.key === 'current_a' ? 'A · + charging / − discharging' : info.unit,
    )
    text('tableMeasurement', info.label + ' (' + info.unit + ')')
    text(
      'historyResolution',
      archive
        ? chartMetric === 'uv'
          ? range === 8760
            ? 'Daily peaks'
            : 'Hourly peaks'
          : archiveSampleMinutes + '-minute samples'
        : range === 720
          ? 'Hourly samples'
          : range === 168
            ? '15-minute samples'
            : 'Actual observations',
    )
    $('chartEmpty').hidden = points.length >= 2
    if (historyFailed)
      $('chartEmpty').innerHTML =
        'History unavailable<small>Select a range to retry.</small>'
    else if (loading)
      $('chartEmpty').innerHTML = historyFailed
        ? 'History unavailable<small>Retrying automatically.</small>'
        : 'Loading history<small>Fetching saved readings.</small>'
    else if (points.length === 1)
      $('chartEmpty').innerHTML =
        'Collecting history<small>1 recorded reading. Waiting for the next upload.</small>'
    else if (!points.length)
      $('chartEmpty').innerHTML = archive
        ? 'No history in this period yet<small>New readings are saved automatically.</small>'
        : 'No history yet<small>Readings will appear as the station reports.</small>'
    text(
      'historyNote',
      points.length
        ? points.length +
            (range > 24 ? ' sample' : ' observation') +
            (points.length === 1 ? '' : 's') +
            ' · since ' +
            historyLabel(points[0].at)
        : loading
          ? 'Loading saved history…'
          : 'No recorded readings yet.',
    )
    $('observationRows').replaceChildren(
      ...points
        .slice(-12)
        .reverse()
        .map((point) => {
          const row = document.createElement('tr')
          for (const value of [
            historyLabel(point.at),
            format(info.convert(point[info.key]), info.decimals) +
              ' ' +
              info.unit,
          ]) {
            const cell = document.createElement('td')
            cell.textContent = value
            row.append(cell)
          }
          return row
        }),
    )
    hoverIndex = -1
    $('chartTooltip').hidden = true
  }

  function showPoint(index) {
    if (!chartPoints.length) return
    hoverIndex = Math.max(0, Math.min(chartPoints.length - 1, index))
    const point = chartPoints[hoverIndex],
      info = chartInfo()
    const tooltip = $('chartTooltip')
    tooltip.textContent =
      historyLabel(point.at) +
      ' · ' +
      format(point.value, info.decimals) +
      ' ' +
      info.unit
    tooltip.hidden = false
    const rect = $('chartWrap').getBoundingClientRect()
    tooltip.style.left =
      Math.max(
        2,
        Math.min(
          rect.width - tooltip.offsetWidth - 2,
          (point.x / chartWidth) * rect.width - tooltip.offsetWidth / 2,
        ),
      ) + 'px'
    const line = $('hoverLine'),
      dot = $('hoverDot')
    if (line) {
      line.setAttribute('x1', point.x)
      line.setAttribute('x2', point.x)
      line.setAttribute('opacity', '.4')
      dot.setAttribute('cx', point.x)
      dot.setAttribute('cy', point.y)
      dot.setAttribute('opacity', '1')
    }
  }
  $('historyChart').addEventListener('pointermove', (event) => {
    if (!chartPoints.length) return
    const svg = $('historyChart'),
      point = svg.createSVGPoint()
    point.x = event.clientX
    point.y = event.clientY
    const xx = point.matrixTransform(svg.getScreenCTM().inverse()).x
    let index = 0
    chartPoints.forEach((point, i) => {
      if (Math.abs(point.x - xx) < Math.abs(chartPoints[index].x - xx))
        index = i
    })
    showPoint(index)
  })
  $('historyChart').addEventListener('pointerleave', () => {
    $('chartTooltip').hidden = true
    $('hoverLine')?.setAttribute('opacity', '0')
    $('hoverDot')?.setAttribute('opacity', '0')
  })
  $('historyChart').addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      showPoint(
        (hoverIndex < 0 ? chartPoints.length - 1 : hoverIndex) +
          (event.key === 'ArrowLeft' ? -1 : 1),
      )
    }
  })
  $('historyChart').addEventListener('blur', () => {
    $('chartTooltip').hidden = true
  })
  document.querySelectorAll('[data-unit]').forEach((button) =>
    button.addEventListener('click', () => {
      unit = button.dataset.unit
      save('sasquatch-units', unit)
      render()
    }),
  )
  document.querySelectorAll('[data-range]').forEach((button) =>
    button.addEventListener('click', () => {
      range = Number(button.dataset.range)
      document.querySelectorAll('[data-range]').forEach((b) => {
        b.classList.toggle('selected', b === button)
        b.setAttribute('aria-pressed', String(b === button))
      })
      renderChart()
      if (isArchiveMetric()) loadArchiveHistory()
      else refresh()
    }),
  )
  document.querySelectorAll('[data-chart]').forEach((button) =>
    button.addEventListener('click', () => {
      chartMetric = button.dataset.chart
      $('historyYear').hidden = !isArchiveMetric()
      $('batteryHistoryMetric').hidden = chartMetric !== 'battery'
      if (!isArchiveMetric() && range === 8760) {
        range = 720
        document.querySelectorAll('[data-range]').forEach((b) => {
          const active = Number(b.dataset.range) === range
          b.classList.toggle('selected', active)
          b.setAttribute('aria-pressed', String(active))
        })
      }
      document.querySelectorAll('[data-chart]').forEach((b) => {
        b.classList.toggle('selected', b === button)
        b.setAttribute('aria-pressed', String(b === button))
      })
      renderChart()
      if (isArchiveMetric()) loadArchiveHistory()
      else refresh()
    }),
  )
  $('batteryHistoryMetric').addEventListener('change', () => {
    batteryHistoryMetric = $('batteryHistoryMetric').value
    renderChart()
  })
  $('motionToggle').addEventListener('click', () => {
    motion = !motion
    save('sasquatch-motion', String(motion))
    setMotion()
  })
  let batteryPreviewTimer
  let batteryPreviewMode = 'live'
  function setBatteryPreview(mode) {
    clearTimeout(batteryPreviewTimer)
    batteryPreviewMode = mode
    $('batteryReadout').dataset.preview = mode
    $('batteryReadout').dataset.flow = mode === 'live' ? 'idle' : mode
    text(
      'batteryFlowLabel',
      mode === 'live'
        ? 'Waiting for BMS readings'
        : (mode === 'charging'
            ? 'Charging animation'
            : 'Discharging animation') + ' · preview only',
    )
    $('batteryFlowLabel').classList.toggle('is-preview', mode !== 'live')
    document.querySelectorAll('[data-battery-preview]').forEach((button) => {
      const selected = button.dataset.batteryPreview === mode
      button.classList.toggle('selected', selected)
      button.setAttribute('aria-pressed', String(selected))
    })
    if (mode === 'live') renderBatteryBank()
    if (mode !== 'live')
      batteryPreviewTimer = setTimeout(() => setBatteryPreview('live'), 12000)
  }
  document
    .querySelectorAll('[data-battery-preview]')
    .forEach((button) =>
      button.addEventListener('click', () =>
        setBatteryPreview(button.dataset.batteryPreview),
      ),
    )
  function endPreview() {
    preview = false
    document.body.classList.remove('preview')
    $('previewBanner').hidden = true
    $('previewButton').setAttribute('aria-pressed', 'false')
    render()
  }
  $('previewButton').addEventListener('click', () => {
    clearTimeout(previewTimer)
    if (preview) {
      endPreview()
      return
    }
    preview = true
    document.body.classList.add('preview')
    $('previewBanner').hidden = false
    $('previewButton').setAttribute('aria-pressed', 'true')
    render()
    previewTimer = setTimeout(endPreview, 12000)
  })

  async function refresh() {
    if (
      isArchiveMetric() &&
      !archiveLoading &&
      Date.now() - archiveFetched > 60000
    )
      loadArchiveHistory(true)
    if (inFlight) return
    inFlight = true
    const abort = new AbortController(),
      timeout = setTimeout(() => abort.abort(), 7000)
    try {
      if (!access) throw Error('Open from Property Monitor')
      const requestedHours = requestedWeatherHours()
      const includeHistory =
        Date.now() - historyFetched > 60000 || requestedHours !== chartHours
      const response = await fetch(
        '/api/devices/property-display?view=dashboard&history=' +
          (includeHistory ? '1' : '0') +
          '&hours=' +
          requestedHours,
        {
          cache: 'no-store',
          signal: abort.signal,
          headers: { Authorization: 'Bearer ' + access },
        },
      )
      if (!response.ok) throw Error('Cannot reach station')
      const next = await response.json()
      if (!next.current || !Array.isArray(next.history))
        throw Error('Invalid station response')
      if (
        includeHistory &&
        requestedHours > 24 &&
        (!Array.isArray(next.chart_history) ||
          next.history_hours !== requestedHours)
      )
        throw Error('Invalid history response')
      if (includeHistory) {
        if (requestedHours === requestedWeatherHours()) {
          chartHistory = next.chart_history || next.history
          chartHours = requestedHours
          historyFetched = Date.now()
        } else historyFetched = 0
      } else next.history = payload?.history || []
      payload = next
      fetchFailed = false
    } catch {
      fetchFailed = true
    } finally {
      clearTimeout(timeout)
      inFlight = false
      render()
    }
  }
  setMotion()
  render()
  refresh()
  setInterval(refresh, 2000)
  setInterval(() => {
    updateClock()
    renderBatteryBank()
  }, 1000)
})()
