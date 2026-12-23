import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { expectDistributionNotices } from './test-fixtures/build-notices';

const directory = process.env.PLOT_SITE_BUILD_DIR;
describe.skipIf(!directory)('hosted production artifact', () => {
  it('resolves every page and its local links without an SPA fallback', () => {
    for (const route of ['', 'app/', 'docs/', 'docs/self-hosted/', 'macos/', 'docs/macos/', 'contributors/']) {
      const html = readFileSync(join(directory!, route, 'index.html'), 'utf8');
      const document = new JSDOM(html).window.document;
      expect(document.title).toContain('Plot-it');
      for (const element of document.querySelectorAll('[src], [href]')) {
        const reference = element.getAttribute('src') ?? element.getAttribute('href')!;
        if (!reference.startsWith('/')) continue;
        expect(reference).toMatch(/^\/Plot-It\//);
        const path = reference.split(/[?#]/)[0]!.slice('/Plot-It/'.length);
        expect(existsSync(join(directory!, path, path.endsWith('/') ? 'index.html' : '')), reference).toBe(true);
      }
    }
    expect(readFileSync(join(directory!, '404.html'), 'utf8')).toContain('Page not found');
    expect(existsSync(join(directory!, 'app/sw.js'))).toBe(true);
    expect(existsSync(join(directory!, 'sw.js'))).toBe(false);
    expect(existsSync(join(directory!, 'manifest.webmanifest'))).toBe(false);
    const release = JSON.parse(readFileSync('site/macos/release.json', 'utf8'));
    const macPage = new JSDOM(readFileSync(join(directory!, 'macos/index.html'), 'utf8'));
    const macDocument = macPage.window.document;
    expect(macDocument.querySelector('#historic-v1 a[href$=".dmg"]')?.getAttribute('href')).toContain('plotit-mcp-v0.1.2-alpha.1/');
    expect(macDocument.body.textContent).toContain('closed-source freeware for personal and commercial use');
    if (release.available && release.version.startsWith('2.')) {
      expect(macDocument.querySelector('#mac-downloads a[href$="/PlotIt-MCP-universal.dmg"]')?.getAttribute('href')).toBe(release.universalUrl);
      expect(macDocument.querySelector('#mac-checksums')?.getAttribute('href')).toBe(release.checksumsUrl);
      expect(macDocument.querySelector('#mac-notes')?.getAttribute('href')).toBe(release.releaseNotesUrl);
    } else {
      expect(macDocument.querySelector('#mac-downloads a[href$="/PlotIt-MCP-universal.dmg"]')).toBeNull();
      expect(macDocument.querySelector('#mac-checksums')).toBeNull();
      expect(macDocument.querySelector('#mac-notes')).toBeNull();
    }
    macPage.window.close();
  });
  it('ships complete browser assets and corresponding website source', () => {
    expect(existsSync(join(directory!, 'CNAME'))).toBe(false);
    const manifest = JSON.parse(readFileSync(join(directory!, 'app/manifest.webmanifest'), 'utf8'));
    expect(manifest).toMatchObject({start_url: './', scope: './'});
    expect(existsSync(join(directory!, '.nojekyll'))).toBe(true);
    const files = readdirSync(join(directory!, 'assets'), { recursive: true, encoding: 'utf8' });
    expect(files.some(file => file.endsWith('.wasm'))).toBe(true);
    expect(files.some(file => /planner[.-]worker/.test(file))).toBe(true);
    for (const file of files.filter(file => file.endsWith('.js'))) {
      const source = readFileSync(join(directory!, 'assets', file), 'utf8');
      for (const forbidden of ['/api/v1/', 'new WebSocket(', 'node:net']) expect(source).not.toContain(forbidden);
    }
    const archive = execFileSync('tar', ['-tzf', join(directory!, 'plot-it-source.tar.gz')], { encoding: 'utf8' });
    expectDistributionNotices(directory!);
    for (const id of ['pf-cad-iso3098', 'pf-cad-iso3098-i']) {
      expect(existsSync(join(directory!, 'fonts/library', id))).toBe(false);
      expect(readdirSync(join(directory!, 'fonts/previews')).some(file => file.startsWith(id))).toBe(false);
      expect(archive).not.toContain(`public/fonts/library/${id}/`);
      expect(archive).not.toContain(`public/fonts/previews/${id}-`);
    }
    expect(archive).not.toContain('output/optional-font-packs/');
    for (const file of ['site/index.html', 'site/app/sw.js', 'scripts/publish-site.mjs', 'docs/SITE_HOSTING.md']) expect(archive).toContain(file);
    for (const name of ['dist-server', 'node_modules', 'package.json', '.github']) expect(existsSync(join(directory!, name))).toBe(false);
  });
});
