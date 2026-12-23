// Sorts intrusion events into plain categories and groups repeats. Used by the server and the browser.
import type { SecurityEvent, Severity } from "./types";

export const THREATS = {
  malware: { label: "Malware", hint: "Traffic that looks like malware, or like a device reporting to an attacker." },
  exploit: { label: "Break-in attempt", hint: "Someone tried to use a known weakness in a program." },
  scan: { label: "Scanning", hint: "Someone probed for open ports or guessed passwords." },
  reputation: { label: "Bad reputation address", hint: "Traffic with an address on a public blocklist." },
  dos: { label: "Flooding", hint: "Traffic meant to overload a service." },
  p2p: { label: "File sharing", hint: "Torrents and similar. Expected if you run such a program." },
  anonymizer: { label: "Tor, VPN or proxy", hint: "Traffic that hides where it goes. Expected if you use one." },
  policy: { label: "Unusual traffic", hint: "Not an attack by itself, but worth knowing about." },
  other: { label: "Unidentified threat", hint: "UniFi didn't say what kind of threat this is in a way HomeLab knows." },
} as const;
export type ThreatCategory = keyof typeof THREATS;

/** Suricata rule groups, the word after "ET" in names like "ET P2P BitTorrent DHT ping request". */
const GROUPS: [ThreatCategory, RegExp][] = [
  ["malware", /^(MALWARE|MOBILE_MALWARE|TROJAN|CNC|BOTCC|COINMINER|WORM|PHISHING|CURRENT_EVENTS|JA3)$/],
  ["exploit", /^(EXPLOIT|EXPLOIT_KIT|WEB_SERVER|WEB_SPECIFIC_APPS|WEB_CLIENT|SHELLCODE|ATTACK_RESPONSE|SQL|ACTIVEX|NETBIOS|RPC)$/],
  ["scan", /^SCAN$/], ["reputation", /^(DROP|CINS|COMPROMISED|DSHIELD|3CORESEC|THREATVIEW)$/], ["dos", /^DOS$/], ["p2p", /^P2P$/], ["anonymizer", /^TOR$/],
  ["policy", /^(POLICY|INFO|HUNTING|GAMES|CHAT|DNS|USER_AGENTS|ADWARE_PUP|REMOTE_ACCESS|DYN_DNS|FILE_SHARING)$/],
];
const WORDS: [ThreatCategory, RegExp][] = [
  ["malware", /\b(malware|trojan|botnet|ransomware|spyware|worms?|virus|coin ?miner|command and control|c2|cnc|botcc|phishing)\b/],
  ["exploit", /\b(exploits?|shellcode|injection|code execution|privilege gain|web application attack)\b/],
  ["scan", /\b(scan|scanner|scanning|port ?scan|sweep|brute force|honeypot|reconnaissance|information leak)\b/],
  ["p2p", /\b(p2p|peer to peer|(bit)?torrents?)\b/],
  ["anonymizer", /\b(tor|vpn|proxy|anonymi[sz]ers?)\b/],
  ["dos", /\b(d?dos|denial of service|flood)\b/],
  ["reputation", /\b(reputation|blocklist|compromised|dshield|spamhaus|cins|ciarmy)\b/],
  ["policy", /\b(policy|suspicious|unusual|bad traffic|not suspicious)\b/],
];

/** Sorts by the first text that says something. Put the most specific text first. */
export function categorize(...texts: unknown[]): ThreatCategory {
  for (const t of texts) {
    if (typeof t !== "string" || !t) continue;
    const group = /\b(?:ET|ETPRO|GPL)\s+(\w+)/.exec(t)?.[1]?.toUpperCase();
    const hit = (group && GROUPS.find(([, re]) => re.test(group))) || WORDS.find(([, re]) => re.test(t.toLowerCase().replace(/[_\-/]+/g, " ")));
    if (hit) return hit[0];
  }
  return "other";
}

const isPublic = (host: string) => /^\d+\.\d+\.\d+\.\d+$/.test(host)
  ? !/^(10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(host)
  : /^[23][0-9a-f]{3}:/i.test(host);

export interface ThreatGroup {
  id: string; category: ThreatCategory; severity: Severity; action: SecurityEvent["action"];
  /** The device on this network, or "" when only outside addresses are known. */
  device: string; outgoing: boolean; others: string[]; count: number; lastAt: string; examples: string[];
}

const LEVEL: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };

/** One entry per kind of threat, device, direction and outcome, worst and newest first. */
export function groupThreats(events: SecurityEvent[]): ThreatGroup[] {
  const out = new Map<string, ThreatGroup>();
  for (const e of events) {
    if (e.kind !== "ids") continue;
    const outgoing = !!e.source && !isPublic(e.source);
    const device = outgoing ? e.source : e.destination && !isPublic(e.destination) ? e.destination : "";
    const other = outgoing ? e.destination : e.source, category = e.category ?? "other";
    const id = [category, outgoing ? "out" : "in", e.action, device].join(":");
    const g = out.get(id) ?? { id, category, severity: e.severity, action: e.action, device, outgoing, others: [], count: 0, lastAt: e.at, examples: [] };
    g.count++;
    if (LEVEL[e.severity] > LEVEL[g.severity]) g.severity = e.severity;
    if (e.at > g.lastAt) g.lastAt = e.at;
    if (other && !g.others.includes(other)) g.others.push(other);
    if (!g.examples.includes(e.message) && g.examples.length < 3) g.examples.push(e.message);
    out.set(id, g);
  }
  return [...out.values()].sort((a, b) => LEVEL[b.severity] - LEVEL[a.severity] || b.lastAt.localeCompare(a.lastAt));
}

export const listSome = (list: string[], max = 3) => list.length > max ? `${list.slice(0, max).join(", ")} and ${list.length - max} more` : list.join(", ");
