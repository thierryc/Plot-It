import { createPublicKey, verify, createHash } from 'node:crypto';

export const UPDATE_FEED = 'https://thierryc.github.io/Plot-It/macos/appcast.xml';
export const UPDATE_PUBLIC_KEY = 'QFrr+iH+H298YP/a6Pn0Aiy0jRKwYUBjl83FW4+b61U=';
export const SPARKLE_VERSION = '2.10.1';
export const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
export function nativeTag(tag) { return /^plotit-mcp-v\d+\.\d+\.\d+(?:-alpha\.\d+)?$/.test(tag); }
export function verifyUpdate(bytes, update) {
  if (!Number.isSafeInteger(update.bytes) || update.bytes !== bytes.length || createHash('sha256').update(bytes).digest('hex') !== update.sha256) throw new Error('Update archive size or checksum mismatch');
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(UPDATE_PUBLIC_KEY, 'base64')]), format: 'der', type: 'spki' });
  if (!verify(null, bytes, key, Buffer.from(update.edSignature, 'base64'))) throw new Error('Invalid Sparkle Ed25519 signature');
}
// V1 ended at CFBundleVersion 27. Keep this floor on every V2 item,
// including stable releases, so skipping one release never bypasses consent.
const firstV2Build = 28;
const upgradeNotice = [
  'PlotIt MCP 2 is closed-source freeware for personal and commercial use.',
  'See the release page for the full license and third-party notices.',
  'If you use V1, installing replaces your Apache 2.0 version.',
  'Choose Install to accept the V2 freeware terms, or skip this upgrade to keep V1.',
].join(' ');

export function appcastItem(artifact, tag) {
  const { update, version, build, channel } = artifact;
  if (!update || !nativeTag(tag) || !/^[012]\.\d+\.\d+$/.test(version) ||
      typeof build !== 'string' || !/^[1-9]\d*$/.test(build) || !Number.isSafeInteger(Number(build)))
    throw new Error('Invalid update metadata');
  const [tagVersion, alpha] = tag.split('-alpha.');
  if (tagVersion !== 'plotit-mcp-v' + version || channel !== (alpha ? 'alpha' : 'stable'))
    throw new Error('Release tag does not match native version/channel');

  const isV2 = version.startsWith('2.');
  if (isV2 !== (Number(build) >= firstV2Build)) throw new Error('Inconsistent version and build for upgrade consent');
  const upgrade = isV2
    ? `<sparkle:minimumAutoupdateVersion>${firstV2Build}</sparkle:minimumAutoupdateVersion>` +
      `<description sparkle:descriptionFormat="plain-text">${xml(upgradeNotice)}</description>`
    : '';
  const url = `https://github.com/thierryc/Plot-It/releases/download/${tag}/PlotIt-MCP-universal.zip`;
  if (update.url !== url || !/^[A-Za-z0-9+/]{86}==$/.test(update.edSignature) || !Number.isSafeInteger(update.bytes) || update.bytes <= 0) throw new Error('Invalid update enclosure');
  return `<item><title>PlotIt MCP ${xml(artifact.version)} · build ${xml(artifact.build)}</title><link>https://github.com/thierryc/Plot-It/releases/tag/${xml(tag)}</link><sparkle:version>${xml(artifact.build)}</sparkle:version><sparkle:shortVersionString>${xml(artifact.version)}</sparkle:shortVersionString>${artifact.channel === 'alpha' ? '<sparkle:channel>alpha</sparkle:channel>' : ''}<sparkle:minimumSystemVersion>14.0</sparkle:minimumSystemVersion>${upgrade}<enclosure url="${xml(url)}" length="${update.bytes}" type="application/octet-stream" sparkle:edSignature="${xml(update.edSignature)}" /></item>`;
}
export function appcast(items) {
  return `<?xml version="1.0" encoding="utf-8"?>\n<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle"><channel><title>PlotIt MCP updates</title><link>https://thierryc.github.io/Plot-It/macos/</link><description>Signed universal macOS releases</description><language>en</language>\n${items.join('\n')}\n</channel></rss>\n`;
}
