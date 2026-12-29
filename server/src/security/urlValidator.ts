import dns from 'node:dns/promises';
import net from 'node:net';

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  allowlisted?: boolean;
  reason?: string;
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((n) => Number(n));
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inCidr4(ip: string, base: string, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  // Strip IPv6 zone index e.g. fe80::1%eth0
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }

  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      ip = mapped;
    }
  }

  if (net.isIPv4(ip)) {
    return (
      inCidr4(ip, '0.0.0.0', 8) ||
      inCidr4(ip, '10.0.0.0', 8) ||
      inCidr4(ip, '100.64.0.0', 10) ||
      inCidr4(ip, '127.0.0.0', 8) ||
      inCidr4(ip, '169.254.0.0', 16) ||
      inCidr4(ip, '172.16.0.0', 12) ||
      inCidr4(ip, '192.0.0.0', 24) ||
      inCidr4(ip, '192.168.0.0', 16) ||
      inCidr4(ip, '198.18.0.0', 15) ||
      inCidr4(ip, '224.0.0.0', 4) ||
      inCidr4(ip, '240.0.0.0', 4)
    );
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    const firstHextet = parseInt(ip.split(':')[0] || '0', 16);
    if (Number.isNaN(firstHextet)) return true;
    // fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast)
    if ((firstHextet & 0xfe00) === 0xfc00) return true;
    if ((firstHextet & 0xffc0) === 0xfe80) return true;
    if ((firstHextet & 0xff00) === 0xff00) return true;
    return false;
  }

  return true;
}

export function isHostAllowlisted(parsedUrl: URL, allowlistPatterns: string[]): boolean {
  const hostname = parsedUrl.hostname.toLowerCase();
  const hostPort = parsedUrl.host.toLowerCase();
  const origin = parsedUrl.origin.toLowerCase();

  for (const rawPattern of allowlistPatterns) {
    const pattern = rawPattern.trim().toLowerCase();
    if (!pattern) continue;

    if (pattern.startsWith('http://') || pattern.startsWith('https://')) {
      try {
        const patternUrl = new URL(pattern);
        if (origin === patternUrl.origin.toLowerCase() && parsedUrl.href.toLowerCase().startsWith(pattern)) {
          return true;
        }
      } catch {
        continue;
      }
    } else if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // .example.com
      if (hostname.endsWith(suffix) && hostname.length > suffix.length) {
        return true;
      }
    } else if (hostname === pattern || hostPort === pattern) {
      return true;
    }
  }

  return false;
}

export async function validateScanTargetUrl(
  rawUrl: string,
  allowlistPatterns: string[],
  resolveDns: (hostname: string) => Promise<Array<{ address: string }>> = (host) =>
    dns.lookup(host, { all: true })
): Promise<UrlValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'Please enter a valid URL including http:// or https://.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      reason: `Unsupported URL protocol "${parsed.protocol}". Only http:// and https:// URLs are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: 'Embedded credentials in URLs are not permitted.',
    };
  }

  const allowlisted = isHostAllowlisted(parsed, allowlistPatterns);
  if (allowlisted) {
    return { valid: true, normalizedUrl: parsed.href, allowlisted: true };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return {
      valid: false,
      reason: `Internal host "${hostname}" is blocked unless added to the administrator allowlist.`,
    };
  }

  if (net.isIP(hostname.replace(/^\[|\]$/g, ''))) {
    if (isPrivateOrReservedIp(hostname)) {
      return {
        valid: false,
        reason: `Internal or reserved IP address "${hostname}" is blocked unless allow-listed.`,
      };
    }
    return { valid: true, normalizedUrl: parsed.href, allowlisted: false };
  }

  try {
    const records = await resolveDns(hostname);
    if (records.length === 0) {
      return { valid: false, reason: `Could not resolve hostname "${hostname}".` };
    }
    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        return {
          valid: false,
          reason: `Hostname "${hostname}" resolves to internal IP "${record.address}", which is blocked unless allow-listed.`,
        };
      }
    }
  } catch {
    return {
      valid: false,
      reason: `DNS lookup failed for "${hostname}". Verify the URL is reachable or allow-list the internal host.`,
    };
  }

  return { valid: true, normalizedUrl: parsed.href, allowlisted: false };
}
