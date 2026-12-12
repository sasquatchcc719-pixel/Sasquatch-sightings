const HOLOGRAM_API_BASE = 'https://dashboard.hologram.io/api/1'
const DEFAULT_DEVICE_ID = '6874649'
const DEFAULT_ORG_ID = '112601'

type HologramCellularLink = {
  id?: number | string | null
  overagelimit?: number | null
  state?: string | null
  whencreated?: string | null
}

type HologramDevice = {
  id?: number | string | null
  name?: string | null
  imei?: string | null
  simcardid?: number | string | null
  intended_plan_data?: number | null
  whenclaimed?: string | null
  links?: { cellular?: HologramCellularLink[] | null } | null
}

type HologramDeviceListResponse = {
  success?: boolean
  data?: HologramDevice[] | null
}

type HologramUsageResponse = {
  success?: boolean
  data?:
    | {
        bytes?: number | string | null
        date?: string | null
      }[]
    | null
}

export type CellularUsage = {
  deviceId: string
  simCardId: string
  usedBytes: number
  limitBytes: number | null
  remainingBytes: number | null
  percentUsed: number | null
  billingPeriodStart: string | null
  billingPeriodEnd: string | null
  status: string | null
  updatedAt: string
}

async function hologramRequest<T>(path: string, apiKey: string): Promise<T> {
  const response = await fetch(`${HOLOGRAM_API_BASE}${path}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${Buffer.from(`apikey:${apiKey}`).toString('base64')}`,
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  })

  if (!response.ok) {
    let providerError = ''
    try {
      const body = (await response.json()) as { error?: unknown }
      if (typeof body.error === 'string') providerError = `: ${body.error}`
    } catch {
      // Keep provider failures concise and never log response bodies wholesale.
    }
    throw new Error(
      `Hologram request failed (${response.status})${providerError}`,
    )
  }
  return response.json() as Promise<T>
}

export async function readCellularUsage(
  selectedDeviceId?: string,
): Promise<CellularUsage> {
  const apiKey = process.env.HOLOGRAM_API_KEY?.trim()
  const deviceId =
    selectedDeviceId ||
    process.env.HOLOGRAM_DEVICE_ID?.trim() ||
    DEFAULT_DEVICE_ID
  const orgId = process.env.HOLOGRAM_ORG_ID?.trim() || DEFAULT_ORG_ID
  if (!apiKey) throw new Error('Hologram usage is not configured')

  const devices = await hologramRequest<HologramDeviceListResponse>(
    `/devices?orgid=${encodeURIComponent(orgId)}&limit=100&withlocation=false`,
    apiKey,
  )
  const device = devices.data?.find(
    (item) =>
      String(item.id) === deviceId || String(item.simcardid) === deviceId,
  )
  const simCardId = device?.simcardid
  if (!devices.success || !device || simCardId == null) {
    const returnedIds =
      devices.data?.map((item) => String(item.id ?? '?')).join(',') || 'none'
    const firstFields = Object.keys(devices.data?.[0] ?? {}).join(',') || 'none'
    throw new Error(
      `Hologram device is unavailable (count=${devices.data?.length ?? 0}; ids=${returnedIds}; fields=${firstFields})`,
    )
  }

  const cellularLinks = device.links?.cellular ?? []
  const cellularLink =
    cellularLinks.find((link) =>
      ['LIVE', 'CONNECTED', 'READY'].includes(link.state?.toUpperCase() ?? ''),
    ) ?? cellularLinks[0]
  const configuredLimit = cellularLink?.overagelimit
  const planData = device.intended_plan_data
  const limitBytes =
    configuredLimit === -1
      ? null
      : typeof configuredLimit === 'number'
        ? Math.max(0, configuredLimit)
        : typeof planData === 'number'
          ? Math.max(0, planData)
          : null

  const now = Date.now()
  const periodDuration = 30 * 24 * 60 * 60 * 1_000
  const activation = Date.parse(
    device.whenclaimed ?? cellularLink?.whencreated ?? '',
  )
  const activationTime = Number.isFinite(activation)
    ? Math.min(activation, now)
    : now - periodDuration
  const periodsSinceActivation = Math.floor(
    (now - activationTime) / periodDuration,
  )
  const periodStart = activationTime + periodsSinceActivation * periodDuration
  const periodEnd = periodStart + periodDuration
  const linkIds = [
    ...new Set(
      cellularLinks
        .map((link) => link.id)
        .filter((id): id is number | string => id != null)
        .map(String),
    ),
  ]
  if (linkIds.length === 0)
    throw new Error('Hologram cellular link is unavailable')
  const usageFilter =
    linkIds.length === 1
      ? `linkid=${encodeURIComponent(linkIds[0])}`
      : `linkids=${encodeURIComponent(linkIds.join(','))}`
  const usage = await hologramRequest<HologramUsageResponse>(
    `/usage/data/daily?orgid=${encodeURIComponent(orgId)}&${usageFilter}&limit=100`,
    apiKey,
  )
  if (!usage.success) throw new Error('Hologram usage is unavailable')
  const usedBytes = (usage.data ?? []).reduce((total, row) => {
    const usageDate = Date.parse(row.date ?? '')
    if (
      Number.isFinite(usageDate) &&
      (usageDate < periodStart || usageDate >= periodEnd)
    )
      return total
    const bytes = Number(row.bytes)
    return Number.isFinite(bytes) ? total + Math.max(0, bytes) : total
  }, 0)

  const safeUsedBytes = Math.max(0, usedBytes)
  const remainingBytes =
    limitBytes == null ? null : Math.max(0, limitBytes - safeUsedBytes)
  const percentUsed =
    limitBytes == null || limitBytes === 0
      ? null
      : Math.min(100, (safeUsedBytes / limitBytes) * 100)

  return {
    deviceId,
    simCardId: String(simCardId),
    usedBytes: safeUsedBytes,
    limitBytes,
    remainingBytes,
    percentUsed,
    billingPeriodStart: new Date(periodStart).toISOString(),
    billingPeriodEnd: new Date(periodEnd).toISOString(),
    status: cellularLink?.state ?? null,
    updatedAt: new Date().toISOString(),
  }
}

export async function listCellularDevices() {
  const apiKey = process.env.HOLOGRAM_API_KEY?.trim()
  if (!apiKey) throw new Error('Hologram usage is not configured')
  const orgId = process.env.HOLOGRAM_ORG_ID?.trim() || DEFAULT_ORG_ID
  const devices = await hologramRequest<HologramDeviceListResponse>(
    `/devices?orgid=${encodeURIComponent(orgId)}&limit=100&withlocation=false`,
    apiKey,
  )
  if (!devices.success) throw new Error('Carrier devices unavailable')
  return (devices.data ?? []).map((d) => ({
    id: String(d.id),
    name: d.name ?? String(d.id),
    imeiLast6: d.imei?.slice(-6) ?? null,
  }))
}
