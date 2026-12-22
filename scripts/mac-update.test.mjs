import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appcast, appcastItem } from './mac-update.mjs';

function fixture(version, build, channel = 'alpha') {
  const tag = 'plotit-mcp-v' + version + (channel === 'alpha' ? '-alpha.1' : '');
  const name = 'PlotIt-MCP-universal.zip';
  const url = 'https://github.com/thierryc/Plot-It/releases/download/' + tag + '/' + name;
  const update = { url, name, bytes: 1, edSignature: Buffer.alloc(64).toString('base64') };
  const artifact = { version, build, channel, architecture: 'universal', notarized: true, sourceDirty: false, update };
  return { artifact, tag };
}

describe('Mac release publisher', () => {
  it('reproduces the V1 build 27 item without adding upgrade fields', () => {
    const { artifact, tag } = fixture('0.1.2', '27');
    artifact.update.bytes = 126614668;
    artifact.update.edSignature = 'TYjTeFNgSBsaP4GG8H6kTCkl9GZNUsK+vuIxJxuc5M5eIqQqUomH2CtR+sWH1eecOs3fi68FamxYFIosrbkjCA==';
    expect(appcastItem(artifact, tag)).toBe(
      '<item><title>PlotIt MCP 0.1.2 · build 27</title><link>https://github.com/thierryc/Plot-It/releases/tag/plotit-mcp-v0.1.2-alpha.1</link>' +
      '<sparkle:version>27</sparkle:version><sparkle:shortVersionString>0.1.2</sparkle:shortVersionString><sparkle:channel>alpha</sparkle:channel>' +
      '<sparkle:minimumSystemVersion>14.0</sparkle:minimumSystemVersion><enclosure url="https://github.com/thierryc/Plot-It/releases/download/plotit-mcp-v0.1.2-alpha.1/PlotIt-MCP-universal.zip" ' +
      'length="126614668" type="application/octet-stream" sparkle:edSignature="' + artifact.update.edSignature + '" /></item>');
  });

  it('keeps the same consent threshold for direct upgrades to alpha and later stable releases', () => {
    const items = [fixture('2.0.0', '28'), fixture('2.3.0', '55', 'stable'), fixture('0.1.2', '27')]
      .map(({ artifact, tag }) => appcastItem(artifact, tag));
    expect(items[0]).toContain('<sparkle:channel>alpha</sparkle:channel>');
    expect(items[1]).not.toContain('sparkle:channel');
    for (const item of items.slice(0, 2)) {
      expect(item).toContain('<sparkle:minimumAutoupdateVersion>28</sparkle:minimumAutoupdateVersion>');
      expect(item).toContain('<description sparkle:descriptionFormat="plain-text">PlotIt MCP 2 is closed-source freeware for personal and commercial use.');
      expect(item).toContain('Choose Install to accept the V2 freeware terms, or skip this upgrade to keep V1.</description>');
    }
    expect(appcast(items).match(/<sparkle:minimumAutoupdateVersion>/g)).toHaveLength(2);
  });

  it('rejects ambiguous builds, tag prefixes and inconsistent release channels', () => {
    for (const { artifact, tag } of [fixture('0.1.2', '28'), fixture('2.0.0', '27'),
      fixture('2.0.0', '028'), fixture('2.0.0', '9007199254740992')])
      expect(() => appcastItem(artifact, tag)).toThrow();
    const { artifact, tag } = fixture('2.0.1', '31');
    expect(() => appcastItem(artifact, tag.replace('2.0.1', '2.0.10'))).toThrow(/tag/);
    expect(() => appcastItem({ ...artifact, channel: 'stable' }, tag)).toThrow(/channel/);
  });

  it('rejects altered notices before archive validation and never trusts a correct item alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plotit-feed-test-'));
    const script = fileURLToPath(new URL('./sync-mac-release.mjs', import.meta.url));
    const { artifact, tag } = fixture('2.0.0', '30');
    const { build, version, channel } = artifact;
    const manifest = { build, version, channel, artifacts: [artifact], distributionStatus: 'signed-and-notarized' };
    const check = () => {
      const child = spawnSync(process.execPath, [script, '--check-local', tag, dir], { cwd: dir, encoding: 'utf8' });
      expect(child.status).toBe(1);
      expect(child.stdout).toBe('');
      return child.stderr;
    };
    try {
      expect(check()).toContain('Missing update manifest');
      writeFileSync(join(dir, 'release-manifest.json'), JSON.stringify(manifest));
      writeFileSync(join(dir, artifact.update.name), 'x');
      const item = appcastItem(artifact, tag);
      const path = join(dir, 'appcast-item.xml');
      for (const invalid of [
        item.replace(/<sparkle:minimumAutoupdateVersion>.*?<\/sparkle:minimumAutoupdateVersion>/, ''),
        item.replace('>28<', '>27<'), item.replace('>28<', '>30<'),
        item.replace(/<description .*?<\/description>/, ''),
        item.replace('closed-source freeware', 'open source'),
        item.replace('</item>', '<extra/></item>'),
      ]) {
        writeFileSync(path, invalid);
        expect(check()).toContain('Appcast item differs');
      }
      writeFileSync(path, item);
      expect(check()).toContain('Update archive size or checksum mismatch');
      expect(readdirSync(dir).sort()).toEqual([artifact.update.name, 'appcast-item.xml', 'release-manifest.json']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
