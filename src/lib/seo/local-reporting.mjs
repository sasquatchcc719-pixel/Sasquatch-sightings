// Read-only, aggregate-only reporting for the existing SEO briefing.
const DAY = 86400000
const localDay = (value) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(value))
const nextDay = (day) => new Date(Date.parse(day + 'T12:00:00Z') + DAY).toISOString().slice(0, 10)
const inside = (day, period) => day >= period.start && day <= period.end
const clean = (value) => typeof value === 'string' ? value.trim() : ''
const empty = () => ({ total: 0, googleNoClick: 0, googleClick: 0, lsa: 0, other: 0, unknown: 0, completed: 0 })
const relation = (value) => Array.isArray(value) ? value[0] : value
const cityOf = (row) => clean(relation(row.ops_service_addresses)?.city) || 'Unknown'
const external = (row) => relation(row.ops_customers)?.is_internal === false
const validSource = (row) => clean(row.lead_source_key)
const click = (row) => Boolean(clean(row.ad_click_id) || clean(row.ad_click_type))
const sourceBucket = (row) => {
  const source = validSource(row)
  if (source === 'google_search') return click(row) ? 'googleClick' : 'googleNoClick'
  if (source === 'google_lsa') return 'lsa'
  if (!source || source === 'other' || source === 'unknown') return 'unknown'
  return 'other'
}

export function summarizeCityBookings(bookings, completed, periods) {
  const result = {}
  for (const name of ['previous', 'current']) {
    const period = periods[name]
    const total = empty()
    const towns = new Map()
    let missingCustomer = 0
    const town = (row) => {
      const label = cityOf(row)
      const key = label.toLowerCase()
      if (!towns.has(key)) towns.set(key, { city: label, ...empty() })
      return towns.get(key)
    }
    const seen = new Set()
    for (const row of bookings) {
      if (row.kind !== 'service' || row.status === 'cancelled' || !row.created_at ||
          !inside(localDay(row.created_at), period) || seen.has(row.id)) continue
      seen.add(row.id)
      if (!external(row)) {
        if (relation(row.ops_customers)?.is_internal !== true) missingCustomer++
        continue
      }
      const field = sourceBucket(row)
      const item = town(row)
      total.total++; total[field]++
      item.total++; item[field]++
    }
    const seenCompleted = new Set()
    for (const row of completed) {
      if (row.kind !== 'service' || row.status !== 'completed' || !row.appointment_date ||
          !inside(row.appointment_date, period) || seenCompleted.has(row.id)) continue
      seenCompleted.add(row.id)
      if (!external(row)) {
        if (relation(row.ops_customers)?.is_internal !== true) missingCustomer++
        continue
      }
      total.completed++; town(row).completed++
    }
    result[name] = { period, total, towns: [...towns.values()].sort((a,b) => a.city.localeCompare(b.city)), missingCustomer }
  }
  return result
}

async function allRows(query) {
  const rows = []
  for (let from = 0; ; from += 500) {
    const {data,error} = await query(from, from + 499)
    if (error || !Array.isArray(data)) throw new Error('Could not read complete SEO evidence')
    rows.push(...data)
    if (data.length < 500) return rows
  }
}

const describe = (t) => t.total + ' booked; Google Search/Maps no recorded ad click ' + t.googleNoClick +
  ', with recorded ad click ' + t.googleClick + ', LSA ' + t.lsa + ', other recorded source ' + t.other +
  ', unknown/other ' + t.unknown + '; ' + t.completed + ' completed by service date'
/** @returns {Promise<import('./briefing').BriefSection>} */
export async function loadCityBookings(db, now, periods) {
  const columns = 'id,created_at,appointment_date,kind,status,lead_source_key,ad_click_id,ad_click_type,ops_customers!customer_id(is_internal),ops_service_addresses!service_address_id(city)'
  const [bookings, completed] = await Promise.all([
    allRows((a,b) => db.from('ops_appointments').select(columns).eq('kind','service')
      .gte('created_at',periods.previous.start + 'T00:00:00Z')
      .lt('created_at',nextDay(periods.current.end) + 'T12:00:00Z').order('id').range(a,b)),
    allRows((a,b) => db.from('ops_appointments').select(columns).eq('kind','service').eq('status','completed')
      .gte('appointment_date',periods.previous.start).lte('appointment_date',periods.current.end).order('id').range(a,b)),
  ])
  const {previous,current} = summarizeCityBookings(bookings,completed,periods)
  return {
    title: 'Weekly bookings by city',
    state: previous.missingCustomer || current.missingCustomer ? 'partial' : 'measured',
    summary: previous.total.total + ' → ' + current.total.total + ' new bookings; Google no recorded ad click ' +
      previous.total.googleNoClick + ' → ' + current.total.googleNoClick + '; LSA ' +
      previous.total.lsa + ' → ' + current.total.lsa + '.',
    detail: [previous,current].map(w => w.period.start + ' to ' + w.period.end + ': ' + describe(w.total) +
      '. Cities: ' + (w.towns.map(t => t.city + ': ' + describe(t)).join(' | ') || 'No eligible rows') +
      '. Unresolved customer classification exclusions (cohort rows): ' + w.missingCustomer + '.').join(' ') +
      ' These are non-cancelled external service appointments created in each complete Mountain-time week. Completed service-date counts are separate, not additional new bookings. No recorded ad click is not proof of organic acquisition.',
    source: 'ops_appointments (saved lead_source_key, ad-click ID/type, created_at, appointment_date and current status); external customers only; city from saved service address. No customer records included in the output.',
    measuredAt: now.toISOString(),
    period: periods.current,
  }
}

const finite = (value) => value !== null && value !== '' && Number.isFinite(Number(value))
const fingerprint = (s) => {
  if (s.platform !== 'google' || !clean(s.place_id) || !clean(s.keyword) ||
      !['mi','km'].includes(s.measurement) || !Number.isInteger(s.grid_size) || s.grid_size <= 0 ||
      !finite(s.radius) || Number(s.radius) <= 0 || !finite(s.center_lat) || !finite(s.center_lng)) return null
  return JSON.stringify([s.place_id,s.keyword,s.platform,s.grid_size,Number(s.radius),s.measurement,Number(s.center_lat),Number(s.center_lng)])
}
const coordinateKey = (p) => JSON.stringify([p.lat,p.lng])
function completeCoordinates(scan, points) {
  const n = scan.grid_size ** 2
  if (scan.points_total !== n || !Array.isArray(points) || points.length !== n ||
      !finite(scan.arp) || Number(scan.arp) < 1 || Number(scan.arp) > 20 ||
      !finite(scan.solv) || Number(scan.solv) < 0 || Number(scan.solv) > 100 ||
      points.some(p => !Number.isFinite(p.lat) || !Number.isFinite(p.lng) ||
        Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180 ||
        (p.rank !== null && (!Number.isInteger(p.rank) || p.rank < 1 || p.rank > 20)))) return null
  const keys = points.map(coordinateKey).sort()
  return new Set(keys).size === n ? keys.join('|') : null
}

export function latestFalconPairs(scans) {
  const groups = new Map()
  for (const scan of scans) {
    const key = fingerprint(scan)
    if (!key) continue
    const rows = groups.get(key) || []
    rows.push(scan); groups.set(key,rows)
  }
  return [...groups.values()].map(rows => rows.sort((a,b) =>
    Date.parse(b.scanned_at) - Date.parse(a.scanned_at) || String(b.id).localeCompare(String(a.id))).slice(0,2))
}

export function compareFalconPair(pair, points, now) {
  const [current, prior] = pair
  const time = Date.parse(current?.scanned_at || '')
  const before = Date.parse(prior?.scanned_at || '')
  if (!Number.isFinite(time) || time > now.getTime()) return 'unavailable'
  if (now.getTime() - time > 8 * DAY) return 'stale'
  if (!prior || !Number.isFinite(before) || before >= time ||
      fingerprint(current) === null || fingerprint(current) !== fingerprint(prior)) return 'unavailable'
  const currentKey = completeCoordinates(current,points[current.id])
  const priorKey = completeCoordinates(prior,points[prior.id])
  if (!currentKey || !priorKey || currentKey !== priorKey) return 'partial'
  return 'measured'
}
const metric = (value) => Number(value).toFixed(2)
/** @returns {Promise<import('./briefing').BriefSection>} */
export async function loadFalconTrends(db, now) {
  const scans = await allRows((a,b) => db.from('local_falcon_scans')
    .select('id,report_key,place_id,keyword,platform,scanned_at,grid_size,radius,measurement,center_lat,center_lng,arp,solv,points_total')
    .eq('platform','google').gte('scanned_at',new Date(now.getTime()-35*DAY).toISOString())
    .lte('scanned_at',now.toISOString()).order('scanned_at',{ascending:false}).order('id').range(a,b))
  const pairs = latestFalconPairs(scans)
  const points = {}
  const needed = pairs.filter(([s,p]) => p && Number.isFinite(Date.parse(s.scanned_at)) &&
    now.getTime()-Date.parse(s.scanned_at) <= 8*DAY).flat()
  // Bound each request by scan ID, never call a scan or credit-spending endpoint.
  for (const scan of needed) {
    points[scan.id] = await allRows((a,b) => db.from('local_falcon_points')
      .select('lat,lng,rank').eq('scan_id',scan.id).order('idx').range(a,b))
  }
  const states = pairs.map(p => compareFalconPair(p,points,now))
  const count = states.filter(s => s === 'measured').length
  const detail = pairs.map(([s,p],i) => {
    const label = s.keyword + ', ' + s.grid_size + '×' + s.grid_size + ', ' + s.radius + ' ' + s.measurement +
      ', center ' + s.center_lat + '/' + s.center_lng + ', ' + String(s.scanned_at).slice(0,10)
    return states[i] === 'measured'
      ? label + ' vs ' + String(p.scanned_at).slice(0,10) + ': ARP ' + metric(p.arp) + ' → ' + metric(s.arp) +
        ', SoLV ' + metric(p.solv) + '% → ' + metric(s.solv) + '%.'
      : label + ': ' + states[i] + '; no comparable trend.'
  }).join(' | ')
  return {
    title:'Local Falcon · comparable Maps trends',
    state: count === pairs.length && count ? 'measured' : count ? 'partial' :
      states.length && states.every(s => s === 'stale') ? 'stale' :
      states.includes('partial') ? 'partial' : 'unavailable',
    summary: count + ' complete comparable stored series; ' + (pairs.length-count) + ' without a current comparison.',
    detail: (detail || 'No Google Maps scan stored in the 35-day window.') +
      ' ARP lower is better; SoLV higher is better. Only exact same settings and coordinate sets; latest attempt retained, no fallback over incomplete grids. Latest scan must be within eight days. Observations are not evidence of causation.',
    source: 'Local Falcon stored Google Maps scans and points · 35-day lookback · ' +
      pairs.map(p => p.map(s => s.report_key || s.id).join(' vs ')).join('; '),
    measuredAt: scans.length ? scans[0].scanned_at : null,
    period: null,
  }
}
