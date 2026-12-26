import { describe, expect, test } from 'bun:test'
import {
  evaluateHomeNetwork,
  isLocalClientIp,
  isWiredEthernetCandidate,
  matchesWifiPattern,
  normalizeMacAddress,
  parseArpMac,
  parseHardwarePorts,
  parseIfconfigVerbose,
  parseIpconfigSummary,
  parseNetworkServiceOrder,
  parseScutilAirPort,
  type HomeNetworkConfig,
} from './networkContext'

const BASE_CONFIG: HomeNetworkConfig = {
  enabled: true,
  wifi_patterns: ['HomeNet'],
  detect_ethernet: true,
  known_wifi_profile_ids: ['0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'],
  known_wifi_gateway_macs: ['aa:11:22:33:44:55'],
}

describe('networkContext parsers and matching', () => {
  test('matches HomeNet Wi-Fi patterns case-insensitively', () => {
    expect(matchesWifiPattern('HomeNet-5G', ['HomeNet'])).toBe(true)
    expect(matchesWifiPattern('HomeNet', ['HomeNet'])).toBe(true)
    expect(matchesWifiPattern('homenet', ['HomeNet'])).toBe(true)
    expect(matchesWifiPattern('CoffeeShopWiFi', ['HomeNet'])).toBe(false)
    expect(matchesWifiPattern(null, ['HomeNet'])).toBe(false)
  })

  test('normalizes MAC addresses including single-digit octets', () => {
    expect(normalizeMacAddress('AA:11:22:33:44:55')).toBe('aa:11:22:33:44:55')
    expect(normalizeMacAddress('4:a:13:37:ee:7')).toBe('04:0a:13:37:ee:07')
    expect(normalizeMacAddress('00:00:00:00:00:00')).toBeNull()
    expect(normalizeMacAddress('(incomplete)')).toBeNull()
  })

  test('classifies local/LAN vs Tailscale/public client IPs', () => {
    expect(isLocalClientIp('127.0.0.1')).toBe(true)
    expect(isLocalClientIp('::1')).toBe(true)
    expect(isLocalClientIp('::ffff:127.0.0.1')).toBe(true)
    expect(isLocalClientIp('192.168.1.50')).toBe(true)
    expect(isLocalClientIp('192.168.70.6')).toBe(true)
    expect(isLocalClientIp('10.0.0.15')).toBe(true)
    expect(isLocalClientIp('100.64.0.10')).toBe(false)
    expect(isLocalClientIp('8.8.8.8')).toBe(false)
  })

  test('parses networksetup hardware ports and service order', () => {
    const ports = parseHardwarePorts(`
Hardware Port: AX88179A
Device: en7
Ethernet Address: f8:e4:3b:37:4c:47

Hardware Port: Wi-Fi
Device: en0
Ethernet Address: fc:b2:14:c8:ae:2e
`)
    expect(ports.get('en7')).toBe('AX88179A')
    expect(ports.get('en0')).toBe('Wi-Fi')

    const order = parseNetworkServiceOrder(`
(2) Ethernet
(Hardware Port: AX88179A, Device: en7)

(3) Wi-Fi
(Hardware Port: Wi-Fi, Device: en0)

(4) iPhone USB
(Hardware Port: iPhone USB, Device: en9)
`)
    expect(order.get('en7')).toBe('Ethernet')
    expect(order.get('en9')).toBe('iPhone USB')
  })

  test('distinguishes wired Ethernet from Wi-Fi, iPhone USB, and Thunderbolt Bridge', () => {
    expect(
      isWiredEthernetCandidate({
        device: 'en7',
        hardwarePort: 'AX88179A',
        serviceName: 'Ethernet',
        ifconfigType: 'USB Ethernet',
        media: 'autoselect (1000baseT <full-duplex>)',
      })
    ).toBe(true)

    expect(
      isWiredEthernetCandidate({
        device: 'en0',
        hardwarePort: 'Wi-Fi',
        serviceName: 'Wi-Fi',
        ifconfigType: 'Wi-Fi',
        media: 'autoselect',
      })
    ).toBe(false)

    expect(
      isWiredEthernetCandidate({
        device: 'en9',
        hardwarePort: 'iPhone USB',
        serviceName: 'iPhone USB',
        ifconfigType: 'Ethernet',
        media: 'autoselect',
      })
    ).toBe(false)

    expect(
      isWiredEthernetCandidate({
        device: 'bridge0',
        hardwarePort: 'Thunderbolt Bridge',
        serviceName: 'Thunderbolt Bridge',
        ifconfigType: 'Ethernet',
        media: 'autoselect',
      })
    ).toBe(false)
  })

  test('parses ifconfig -v, scutil AirPort, ipconfig summary, and arp', () => {
    const ifc = parseIfconfigVerbose(`
en7: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500
	inet 192.168.70.6 netmask 0xffffff00 broadcast 192.168.70.255
	media: autoselect (1000baseT <full-duplex>)
	status: active
	type: USB Ethernet
`)
    expect(ifc.active).toBe(true)
    expect(ifc.type).toBe('USB Ethernet')
    expect(ifc.ipv4).toBe('192.168.70.6')

    const airport = parseScutilAirPort(`
  Power Status : TRUE
  ProfileID : 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
  SSID_STR : 
  SmartCCADesenseSupported : TRUE
`)
    expect(airport.powerOn).toBe(true)
    expect(airport.profileId).toBe('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef')
    expect(airport.ssid).toBeNull()

    const summary = parseIpconfigSummary(`
  LinkStatusActive : TRUE
  Router : 192.168.1.1
  SSID : <redacted>
`)
    expect(summary.linkActive).toBe(true)
    expect(summary.router).toBe('192.168.1.1')
    expect(summary.ssid).toBeNull()

    expect(
      parseArpMac('? (192.168.1.1) at aa:11:22:33:44:55 on en0 ifscope [ethernet]', 'en0')
    ).toBe('aa:11:22:33:44:55')
  })
})

describe('evaluateHomeNetwork', () => {
  test('detects home via Ethernet alone', () => {
    const status = evaluateHomeNetwork(
      BASE_CONFIG,
      {
        ethernetInterfaces: [{ device: 'en7', port: 'AX88179A', service: 'Ethernet', ipv4: '192.168.70.6' }],
        wifiConnected: false,
        wifiSsid: null,
        wifiProfileId: null,
        wifiGatewayMac: null,
        locationAuth: 'authorized',
      },
      '127.0.0.1'
    )
    expect(status.is_home).toBe(true)
    expect(status.should_disable_privacy).toBe(true)
    expect(status.reason).toBe('ethernet')
  })

  test('detects home via live HomeNet Wi-Fi SSID', () => {
    const status = evaluateHomeNetwork(
      BASE_CONFIG,
      {
        ethernetInterfaces: [],
        wifiConnected: true,
        wifiSsid: 'HomeNet-5G',
        wifiProfileId: 'other-profile',
        wifiGatewayMac: 'aa:bb:cc:dd:ee:ff',
        locationAuth: 'authorized',
      },
      '127.0.0.1'
    )
    expect(status.is_home).toBe(true)
    expect(status.wifi_home).toBe(true)
    expect(status.wifi_matched_by).toBe('ssid')
    expect(status.should_disable_privacy).toBe(true)
    expect(status.reason).toBe('wifi')
  })

  test('authoritative non-home live SSID overrides fingerprint fallback', () => {
    const status = evaluateHomeNetwork(
      BASE_CONFIG,
      {
        ethernetInterfaces: [],
        wifiConnected: true,
        wifiSsid: 'CoffeeShopWiFi',
        wifiProfileId: BASE_CONFIG.known_wifi_profile_ids[0],
        wifiGatewayMac: BASE_CONFIG.known_wifi_gateway_macs[0],
        locationAuth: 'authorized',
      },
      '127.0.0.1'
    )
    expect(status.is_home).toBe(false)
    expect(status.wifi_home).toBe(false)
    expect(status.should_disable_privacy).toBe(false)
    expect(status.reason).toBe('away')
  })

  test('falls back to home Wi-Fi fingerprint when macOS redacts SSID', () => {
    const status = evaluateHomeNetwork(
      BASE_CONFIG,
      {
        ethernetInterfaces: [],
        wifiConnected: true,
        wifiSsid: null,
        wifiProfileId: null,
        wifiGatewayMac: 'aa:11:22:33:44:55',
        locationAuth: 'not_determined',
      },
      '127.0.0.1'
    )
    expect(status.is_home).toBe(true)
    expect(status.wifi_matched_by).toBe('fingerprint')
    expect(status.should_disable_privacy).toBe(true)
  })

  test('does not disable privacy for remote Tailscale clients even when host Mac is home', () => {
    const status = evaluateHomeNetwork(
      BASE_CONFIG,
      {
        ethernetInterfaces: [{ device: 'en7', port: 'AX88179A', service: 'Ethernet', ipv4: '192.168.70.6' }],
        wifiConnected: true,
        wifiSsid: 'HomeNet-5G',
        wifiProfileId: null,
        wifiGatewayMac: null,
        locationAuth: 'authorized',
      },
      '100.64.0.10'
    )
    expect(status.is_home).toBe(true)
    expect(status.client_is_local).toBe(false)
    expect(status.should_disable_privacy).toBe(false)
  })
})
