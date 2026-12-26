import os from 'os'
import type { Database } from 'bun:sqlite'
import { getSetting, setSetting } from './db'

export type LocationAuthStatus =
  | 'authorized'
  | 'not_determined'
  | 'denied'
  | 'restricted'
  | 'unknown'

export interface EthernetInterfaceInfo {
  device: string
  port: string
  service: string | null
  ipv4: string
}

export interface HomeNetworkConfig {
  enabled: boolean
  wifi_patterns: string[]
  detect_ethernet: boolean
  known_wifi_profile_ids: string[]
  known_wifi_gateway_macs: string[]
}

export interface HomeNetworkStatus {
  enabled: boolean
  is_home: boolean
  client_is_local: boolean
  should_disable_privacy: boolean
  reason: 'both' | 'ethernet' | 'wifi' | 'away' | 'disabled'
  summary: string
  ethernet_connected: boolean
  ethernet_interfaces: EthernetInterfaceInfo[]
  wifi_connected: boolean
  wifi_home: boolean
  wifi_ssid: string | null
  wifi_matched_by: 'ssid' | 'fingerprint' | null
  wifi_profile_id: string | null
  wifi_gateway_mac: string | null
  wifi_patterns: string[]
  detect_ethernet: boolean
  location_auth: LocationAuthStatus
  checked_at: string
}

export interface MenuBarWifiReport {
  wifi_ssid: string | null
  wifi_interface: string | null
  location_auth: LocationAuthStatus
  reported_at: number
}

const SETTING_KEY = 'home_network_config'
const DEFAULT_WIFI_PATTERNS: string[] = []
// Users configure their own home Wi-Fi SSID patterns or router fingerprints in Settings.
const DEFAULT_KNOWN_WIFI_PROFILE_IDS: string[] = []
const DEFAULT_KNOWN_WIFI_GATEWAY_MACS: string[] = []

const REPORT_FRESH_MS = 120_000
const HARDWARE_PORT_CACHE_MS = 60_000
const SNAPSHOT_CACHE_MS = 4_000

let lastMenuBarReport: MenuBarWifiReport | null = null
let hardwarePortCache: {
  at: number
  ports: Map<string, string>
  services: Map<string, string>
} | null = null
let cachedHostSnapshot: {
  at: number
  ifaceFingerprint: string
  status: Omit<HomeNetworkStatus, 'client_is_local' | 'should_disable_privacy'>
} | null = null

export function normalizeMacAddress(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim().toLowerCase()
  const parts = trimmed.split(':')
  if (parts.length !== 6) return null
  const normalized: string[] = []
  for (const part of parts) {
    if (!/^[0-9a-f]{1,2}$/.test(part)) return null
    normalized.push(part.padStart(2, '0'))
  }
  const joined = normalized.join(':')
  if (joined === '00:00:00:00:00:00' || joined === 'ff:ff:ff:ff:ff:ff') return null
  return joined
}

export function isLocalClientIp(clientIp: string | null | undefined): boolean {
  if (!clientIp) return true
  const ip = clientIp.trim().replace(/^::ffff:/i, '')
  if (!ip || ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true
  if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return false
  const a = Number(m[1])
  const b = Number(m[2])
  if (a === 127) return true
  if (a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  // Explicitly treat Tailscale CGNAT (100.64.0.0/10) and public IPs as remote
  if (a === 100 && b >= 64 && b <= 127) return false
  return false
}

export function sanitizeSsid(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^<redacted>$/i.test(trimmed) || /^redacted$/i.test(trimmed)) return null
  return trimmed
}

export function matchesWifiPattern(ssid: string | null, patterns: string[]): boolean {
  if (!ssid) return false
  const needle = ssid.trim().toLowerCase()
  if (!needle) return false
  return patterns.some((p) => {
    const clean = p.trim().toLowerCase()
    return clean.length > 0 && needle.includes(clean)
  })
}

export function parseHardwarePorts(output: string): Map<string, string> {
  const map = new Map<string, string>()
  let currentPort: string | null = null
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    const portMatch = line.match(/^Hardware Port:\s*(.+)$/i)
    if (portMatch) {
      currentPort = portMatch[1].trim()
      continue
    }
    const devMatch = line.match(/^Device:\s*(\S+)$/i)
    if (devMatch && currentPort) {
      map.set(devMatch[1].trim(), currentPort)
      currentPort = null
    }
  }
  return map
}

export function parseNetworkServiceOrder(output: string): Map<string, string> {
  const map = new Map<string, string>()
  let currentService: string | null = null
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    const svcMatch = line.match(/^\(\d+\)\s+(.+)$/)
    if (svcMatch) {
      currentService = svcMatch[1].trim()
      continue
    }
    const devMatch = line.match(/Device:\s*([a-z0-9]+)/i)
    if (devMatch && currentService) {
      map.set(devMatch[1].trim(), currentService)
      currentService = null
    }
  }
  return map
}

export function parseIfconfigVerbose(output: string): {
  active: boolean
  type: string | null
  media: string | null
  ipv4: string | null
} {
  const active = /\bstatus:\s*active\b/i.test(output)
  const typeMatch = output.match(/^\s*type:\s*(.+)$/im)
  const mediaMatch = output.match(/^\s*media:\s*(.+)$/im)
  const ipv4Match = output.match(/^\s*inet\s+(\d+\.\d+\.\d+\.\d+)\b/im)
  return {
    active,
    type: typeMatch ? typeMatch[1].trim() : null,
    media: mediaMatch ? mediaMatch[1].trim() : null,
    ipv4: ipv4Match ? ipv4Match[1].trim() : null,
  }
}

export function isWiredEthernetCandidate(params: {
  device: string
  hardwarePort: string | null
  serviceName: string | null
  ifconfigType: string | null
  media: string | null
}): boolean {
  const { device, hardwarePort, serviceName, ifconfigType, media } = params
  if (!/^en\d+$/.test(device)) return false

  const combinedMeta = `${hardwarePort || ''} ${serviceName || ''} ${ifconfigType || ''}`.toLowerCase()
  if (
    /\bwi-?fi\b/.test(combinedMeta) ||
    /\bairport\b/.test(combinedMeta) ||
    /\biphone\b/.test(combinedMeta) ||
    /\bipad\b/.test(combinedMeta) ||
    /\bcellular\b/.test(combinedMeta) ||
    /\bbluetooth\b/.test(combinedMeta) ||
    /\bthunderbolt bridge\b/.test(combinedMeta) ||
    /\bbridge\b/.test(combinedMeta)
  ) {
    return false
  }

  if (ifconfigType && /\bethernet\b/i.test(ifconfigType)) return true
  if (media && /(100baseTX|1000baseT|2500baseT|5000baseT|10Gbase)/i.test(media)) return true
  if (
    hardwarePort &&
    /(ethernet|\blan\b|ax88179|realtek|\brtl\d|asix|usb\s*10\/100|belkin|caldigit|anker)/i.test(hardwarePort)
  ) {
    return true
  }
  if (serviceName && /\bethernet\b|\blan\b/i.test(serviceName)) return true
  return false
}

export function parseScutilAirPort(output: string): {
  powerOn: boolean
  profileId: string | null
  ssid: string | null
} {
  const powerMatch = output.match(/^[ \t]*Power Status[ \t]*:[ \t]*(\S+)/im)
  const profileMatch = output.match(/^[ \t]*ProfileID[ \t]*:[ \t]*([0-9a-f]{16,})/im)
  const ssidMatch = output.match(/^[ \t]*SSID_STR[ \t]*:[ \t]*([^\r\n]*)$/im)
  return {
    powerOn: powerMatch ? powerMatch[1].toUpperCase() === 'TRUE' : false,
    profileId: profileMatch ? profileMatch[1].trim().toLowerCase() : null,
    ssid: sanitizeSsid(ssidMatch ? ssidMatch[1] : null),
  }
}

export function parseIpconfigSummary(output: string): {
  linkActive: boolean
  router: string | null
  ssid: string | null
} {
  const linkMatch = output.match(/^[ \t]*LinkStatusActive[ \t]*:[ \t]*(\S+)/im)
  const routerMatch = output.match(/^[ \t]*Router[ \t]*:[ \t]*(\d+\.\d+\.\d+\.\d+)/im)
  const ssidMatch = output.match(/^[ \t]*SSID[ \t]*:[ \t]*([^\r\n]*)$/im)
  return {
    linkActive: linkMatch ? linkMatch[1].toUpperCase() === 'TRUE' : false,
    router: routerMatch ? routerMatch[1].trim() : null,
    ssid: sanitizeSsid(ssidMatch ? ssidMatch[1] : null),
  }
}

export function parseArpMac(output: string, device?: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    if (device && !new RegExp(`\\bon\\s+${device}\\b`).test(line)) continue
    const match = line.match(/\bat\s+([0-9a-f:]+)\b/i)
    if (match) {
      const mac = normalizeMacAddress(match[1])
      if (mac) return mac
    }
  }
  return null
}

function dedupeStrings(items: string[], lowercase = false): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    const clean = item.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(lowercase ? key : clean)
  }
  return out
}

export function getHomeNetworkConfig(db: Database): HomeNetworkConfig {
  const raw = getSetting(db, SETTING_KEY)
  if (!raw) {
    return {
      enabled: true,
      wifi_patterns: [...DEFAULT_WIFI_PATTERNS],
      detect_ethernet: true,
      known_wifi_profile_ids: [...DEFAULT_KNOWN_WIFI_PROFILE_IDS],
      known_wifi_gateway_macs: [...DEFAULT_KNOWN_WIFI_GATEWAY_MACS],
    }
  }
  try {
    const parsed = JSON.parse(raw) as Partial<HomeNetworkConfig>
    const wifiPatterns = Array.isArray(parsed.wifi_patterns)
      ? dedupeStrings(parsed.wifi_patterns.map(String))
      : [...DEFAULT_WIFI_PATTERNS]
    const profileIds = Array.isArray(parsed.known_wifi_profile_ids)
      ? dedupeStrings(parsed.known_wifi_profile_ids.map(String), true)
      : [...DEFAULT_KNOWN_WIFI_PROFILE_IDS]
    const gatewayMacs = Array.isArray(parsed.known_wifi_gateway_macs)
      ? dedupeStrings(
          parsed.known_wifi_gateway_macs
            .map((m) => normalizeMacAddress(String(m)))
            .filter((m): m is string => Boolean(m)),
          true
        )
      : [...DEFAULT_KNOWN_WIFI_GATEWAY_MACS]
    return {
      enabled: parsed.enabled !== false,
      wifi_patterns: wifiPatterns.length > 0 ? wifiPatterns : [...DEFAULT_WIFI_PATTERNS],
      detect_ethernet: parsed.detect_ethernet !== false,
      known_wifi_profile_ids: profileIds,
      known_wifi_gateway_macs: gatewayMacs,
    }
  } catch {
    return {
      enabled: true,
      wifi_patterns: [...DEFAULT_WIFI_PATTERNS],
      detect_ethernet: true,
      known_wifi_profile_ids: [...DEFAULT_KNOWN_WIFI_PROFILE_IDS],
      known_wifi_gateway_macs: [...DEFAULT_KNOWN_WIFI_GATEWAY_MACS],
    }
  }
}

export function saveHomeNetworkConfig(db: Database, config: HomeNetworkConfig): HomeNetworkConfig {
  const normalized: HomeNetworkConfig = {
    enabled: Boolean(config.enabled),
    wifi_patterns: dedupeStrings(config.wifi_patterns || DEFAULT_WIFI_PATTERNS),
    detect_ethernet: Boolean(config.detect_ethernet),
    known_wifi_profile_ids: dedupeStrings(config.known_wifi_profile_ids || [], true),
    known_wifi_gateway_macs: dedupeStrings(
      (config.known_wifi_gateway_macs || [])
        .map((m) => normalizeMacAddress(m))
        .filter((m): m is string => Boolean(m)),
      true
    ),
  }
  if (normalized.wifi_patterns.length === 0) {
    normalized.wifi_patterns = [...DEFAULT_WIFI_PATTERNS]
  }
  setSetting(db, SETTING_KEY, JSON.stringify(normalized))
  cachedHostSnapshot = null
  return normalized
}

export function updateHomeNetworkConfig(
  db: Database,
  patch: {
    enabled?: boolean
    wifi_patterns?: string[]
    detect_ethernet?: boolean
    trust_current_wifi?: boolean
    reset_trusted_fingerprints?: boolean
  }
): HomeNetworkConfig {
  const cur = getHomeNetworkConfig(db)
  const next: HomeNetworkConfig = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
    wifi_patterns:
      patch.wifi_patterns !== undefined
        ? dedupeStrings(patch.wifi_patterns.map(String))
        : cur.wifi_patterns,
    detect_ethernet:
      patch.detect_ethernet !== undefined ? Boolean(patch.detect_ethernet) : cur.detect_ethernet,
    known_wifi_profile_ids: patch.reset_trusted_fingerprints ? [] : [...cur.known_wifi_profile_ids],
    known_wifi_gateway_macs: patch.reset_trusted_fingerprints ? [] : [...cur.known_wifi_gateway_macs],
  }

  if (patch.trust_current_wifi) {
    const probe = detectHostNetworkRaw()
    if (probe.wifiProfileId) next.known_wifi_profile_ids.push(probe.wifiProfileId)
    if (probe.wifiGatewayMac) next.known_wifi_gateway_macs.push(probe.wifiGatewayMac)
  }

  return saveHomeNetworkConfig(db, next)
}

export function recordMenuBarWifiReport(input: {
  wifi_ssid?: string | null
  wifi_interface?: string | null
  location_auth?: string | null
}): MenuBarWifiReport {
  const validAuth: LocationAuthStatus[] = [
    'authorized',
    'not_determined',
    'denied',
    'restricted',
    'unknown',
  ]
  const auth = validAuth.includes(input.location_auth as LocationAuthStatus)
    ? (input.location_auth as LocationAuthStatus)
    : 'unknown'
  const report: MenuBarWifiReport = {
    wifi_ssid: sanitizeSsid(input.wifi_ssid),
    wifi_interface: input.wifi_interface ? String(input.wifi_interface).trim() || null : null,
    location_auth: auth,
    reported_at: Date.now(),
  }
  lastMenuBarReport = report
  cachedHostSnapshot = null
  return report
}

function runCmd(args: string[], stdinText?: string): string {
  try {
    const res = Bun.spawnSync(args, {
      stdin: stdinText ? new TextEncoder().encode(stdinText) : undefined,
      stdout: 'pipe',
      stderr: 'ignore',
    })
    if (res.exitCode !== 0 && !res.stdout?.length) return ''
    return new TextDecoder().decode(res.stdout)
  } catch {
    return ''
  }
}

function getHardwarePortMetadata(force = false): {
  ports: Map<string, string>
  services: Map<string, string>
} {
  const now = Date.now()
  if (!force && hardwarePortCache && now - hardwarePortCache.at < HARDWARE_PORT_CACHE_MS) {
    return { ports: hardwarePortCache.ports, services: hardwarePortCache.services }
  }
  const portsOut = runCmd(['/usr/sbin/networksetup', '-listallhardwareports'])
  const orderOut = runCmd(['/usr/sbin/networksetup', '-listnetworkserviceorder'])
  const ports = parseHardwarePorts(portsOut)
  const services = parseNetworkServiceOrder(orderOut)
  hardwarePortCache = { at: now, ports, services }
  return { ports, services }
}

export function getActiveIpv4Fingerprint(): {
  fingerprint: string
  enIpv4: Map<string, string>
} {
  const ifaces = os.networkInterfaces()
  const enIpv4 = new Map<string, string>()
  const parts: string[] = []
  for (const name of Object.keys(ifaces).sort()) {
    if (!/^en\d+$/.test(name)) continue
    const addrs = ifaces[name] || []
    const v4 = addrs.find(
      (a) => a.family === 'IPv4' && !a.internal && a.address && !a.address.startsWith('169.254.')
    )
    if (v4) {
      enIpv4.set(name, v4.address)
      parts.push(`${name}=${v4.address}`)
    }
  }
  return { fingerprint: parts.join(','), enIpv4 }
}

interface RawHostNetworkProbe {
  ethernetInterfaces: EthernetInterfaceInfo[]
  wifiDevice: string | null
  wifiConnected: boolean
  wifiSsid: string | null
  wifiProfileId: string | null
  wifiGatewayMac: string | null
  locationAuth: LocationAuthStatus
}

function detectHostNetworkRaw(forcePortRefresh = false): RawHostNetworkProbe {
  const { enIpv4 } = getActiveIpv4Fingerprint()
  const { ports, services } = getHardwarePortMetadata(forcePortRefresh)

  // Locate Wi-Fi device (typically en0)
  let wifiDevice: string | null = null
  for (const [dev, port] of ports.entries()) {
    if (/wi-?fi|airport/i.test(port)) {
      wifiDevice = dev
      break
    }
  }
  if (!wifiDevice && enIpv4.has('en0')) {
    wifiDevice = 'en0'
  }

  // Detect active wired Ethernet interfaces
  const ethernetInterfaces: EthernetInterfaceInfo[] = []
  for (const [device, ipv4] of enIpv4.entries()) {
    if (device === wifiDevice) continue
    let port = ports.get(device) || null
    let service = services.get(device) || null
    // If a USB Ethernet adapter was just plugged in and wasn't in cache, refresh metadata once
    if (!port && !forcePortRefresh) {
      const refreshed = getHardwarePortMetadata(true)
      port = refreshed.ports.get(device) || null
      service = refreshed.services.get(device) || null
    }
    const ifOut = runCmd(['/sbin/ifconfig', '-v', device])
    const parsedIf = parseIfconfigVerbose(ifOut)
    if (!parsedIf.active) continue
    if (
      isWiredEthernetCandidate({
        device,
        hardwarePort: port,
        serviceName: service,
        ifconfigType: parsedIf.type,
        media: parsedIf.media,
      })
    ) {
      ethernetInterfaces.push({
        device,
        port: port || parsedIf.type || 'Ethernet',
        service,
        ipv4,
      })
    }
  }

  // Detect Wi-Fi status, live SSID (from menu bar CoreWLAN or OS), ProfileID, and router ARP MAC
  let wifiConnected = false
  let wifiSsid: string | null = null
  let wifiProfileId: string | null = null
  let wifiGatewayMac: string | null = null

  const freshReport =
    lastMenuBarReport && Date.now() - lastMenuBarReport.reported_at <= REPORT_FRESH_MS
      ? lastMenuBarReport
      : null
  const locationAuth: LocationAuthStatus = freshReport?.location_auth || 'unknown'

  if (wifiDevice && enIpv4.has(wifiDevice)) {
    const airportOut = runCmd(['/usr/sbin/scutil'], `show State:/Network/Interface/${wifiDevice}/AirPort\n`)
    const airport = parseScutilAirPort(airportOut)
    const summaryOut = runCmd(['/usr/sbin/ipconfig', 'getsummary', wifiDevice])
    const summary = parseIpconfigSummary(summaryOut)

    wifiConnected = summary.linkActive || airport.powerOn
    wifiProfileId = airport.profileId
    wifiSsid = freshReport?.wifi_ssid || summary.ssid || airport.ssid || null

    if (wifiConnected && summary.router) {
      const arpOut = runCmd(['/usr/sbin/arp', '-n', summary.router])
      wifiGatewayMac = parseArpMac(arpOut, wifiDevice)
    }
  }

  return {
    ethernetInterfaces,
    wifiDevice,
    wifiConnected,
    wifiSsid,
    wifiProfileId,
    wifiGatewayMac,
    locationAuth,
  }
}

export function evaluateHomeNetwork(
  config: HomeNetworkConfig,
  probe: {
    ethernetInterfaces: EthernetInterfaceInfo[]
    wifiConnected: boolean
    wifiSsid: string | null
    wifiProfileId: string | null
    wifiGatewayMac: string | null
    locationAuth: LocationAuthStatus
  },
  clientIp?: string | null
): HomeNetworkStatus {
  const ethernetConnected = probe.ethernetInterfaces.length > 0
  const ethernetHome = config.detect_ethernet && ethernetConnected

  let wifiHome = false
  let wifiMatchedBy: 'ssid' | 'fingerprint' | null = null

  if (probe.wifiConnected) {
    if (probe.wifiSsid) {
      // Authoritative live SSID match from CoreWLAN / OS
      if (matchesWifiPattern(probe.wifiSsid, config.wifi_patterns)) {
        wifiHome = true
        wifiMatchedBy = 'ssid'
      }
    } else {
      // macOS redacted the SSID; fall back to learned home Wi-Fi ProfileID / router gateway MAC
      const profileMatch =
        Boolean(probe.wifiProfileId) &&
        config.known_wifi_profile_ids.includes(probe.wifiProfileId!.toLowerCase())
      const macMatch =
        Boolean(probe.wifiGatewayMac) &&
        config.known_wifi_gateway_macs.includes(probe.wifiGatewayMac!.toLowerCase())
      if (profileMatch || macMatch) {
        wifiHome = true
        wifiMatchedBy = 'fingerprint'
      }
    }
  }

  const isHome = ethernetHome || wifiHome
  const clientIsLocal = isLocalClientIp(clientIp)
  const shouldDisablePrivacy = config.enabled && isHome && clientIsLocal

  let reason: HomeNetworkStatus['reason'] = 'away'
  if (!config.enabled) reason = 'disabled'
  else if (ethernetHome && wifiHome) reason = 'both'
  else if (ethernetHome) reason = 'ethernet'
  else if (wifiHome) reason = 'wifi'

  const ethLabel =
    probe.ethernetInterfaces.length > 0
      ? `Ethernet (${probe.ethernetInterfaces.map((e) => e.device).join(', ')})`
      : null
  const wifiLabel = wifiHome
    ? `Wi-Fi (${probe.wifiSsid || config.wifi_patterns[0] || 'Home'})`
    : null

  let summary = 'Away'
  if (ethLabel && wifiLabel) summary = `Home via ${ethLabel} & ${wifiLabel}`
  else if (ethLabel && ethernetHome) summary = `Home via ${ethLabel}`
  else if (wifiLabel) summary = `Home via ${wifiLabel}`
  else if (probe.wifiConnected && probe.wifiSsid) summary = `Away (${probe.wifiSsid})`
  else if (probe.wifiConnected) summary = 'Away (Wi-Fi)'

  return {
    enabled: config.enabled,
    is_home: isHome,
    client_is_local: clientIsLocal,
    should_disable_privacy: shouldDisablePrivacy,
    reason,
    summary,
    ethernet_connected: ethernetConnected,
    ethernet_interfaces: probe.ethernetInterfaces,
    wifi_connected: probe.wifiConnected,
    wifi_home: wifiHome,
    wifi_ssid: probe.wifiSsid,
    wifi_matched_by: wifiMatchedBy,
    wifi_profile_id: probe.wifiProfileId,
    wifi_gateway_mac: probe.wifiGatewayMac,
    wifi_patterns: config.wifi_patterns,
    detect_ethernet: config.detect_ethernet,
    location_auth: probe.locationAuth,
    checked_at: new Date().toISOString(),
  }
}

export function getHomeNetworkStatus(
  db: Database,
  clientIp?: string | null,
  opts?: { force?: boolean }
): HomeNetworkStatus {
  const now = Date.now()
  const { fingerprint } = getActiveIpv4Fingerprint()
  const config = getHomeNetworkConfig(db)

  let hostPart: Omit<HomeNetworkStatus, 'client_is_local' | 'should_disable_privacy'>
  if (
    !opts?.force &&
    cachedHostSnapshot &&
    cachedHostSnapshot.ifaceFingerprint === fingerprint &&
    now - cachedHostSnapshot.at < SNAPSHOT_CACHE_MS
  ) {
    hostPart = cachedHostSnapshot.status
  } else {
    const probe = detectHostNetworkRaw(Boolean(opts?.force))
    const evaluated = evaluateHomeNetwork(config, probe, '127.0.0.1')

    // Auto-learn ProfileID & gateway MAC whenever live CoreWLAN SSID matches a home Wi-Fi pattern
    if (evaluated.wifi_home && evaluated.wifi_matched_by === 'ssid') {
      let dirty = false
      const nextProfileIds = [...config.known_wifi_profile_ids]
      const nextGatewayMacs = [...config.known_wifi_gateway_macs]
      if (probe.wifiProfileId && !nextProfileIds.includes(probe.wifiProfileId)) {
        nextProfileIds.push(probe.wifiProfileId)
        dirty = true
      }
      if (probe.wifiGatewayMac && !nextGatewayMacs.includes(probe.wifiGatewayMac)) {
        nextGatewayMacs.push(probe.wifiGatewayMac)
        dirty = true
      }
      if (dirty) {
        saveHomeNetworkConfig(db, {
          ...config,
          known_wifi_profile_ids: nextProfileIds,
          known_wifi_gateway_macs: nextGatewayMacs,
        })
      }
    }

    const { client_is_local: _c, should_disable_privacy: _s, ...rest } = evaluated
    hostPart = rest
    cachedHostSnapshot = {
      at: now,
      ifaceFingerprint: fingerprint,
      status: hostPart,
    }
  }

  const clientIsLocal = isLocalClientIp(clientIp)
  return {
    ...hostPart,
    client_is_local: clientIsLocal,
    should_disable_privacy: hostPart.enabled && hostPart.is_home && clientIsLocal,
  }
}

export function clearHomeNetworkCache(): void {
  cachedHostSnapshot = null
  hardwarePortCache = null
}
