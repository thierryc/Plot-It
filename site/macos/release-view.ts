type Release = {
  available: boolean; version: string; channel: string; build?: string;
  releaseNotesUrl: string; universalUrl: string; checksumsUrl: string;
};

// Both the static HTML and the browser use the same public manifest. A V1
// release never becomes a download button labelled V2.
export function showMacRelease(doc: Document, release: Release) {
  const downloads = doc.getElementById('mac-downloads')!;
  const links = doc.getElementById('mac-release-links')!;
  const status = doc.getElementById('mac-release-status')!;
  for (const a of downloads.querySelectorAll('[data-mac-release]')) a.remove();
  links.replaceChildren();
  status.textContent = 'V2 is awaiting public release. The historical V1 download remains available below.';
  if (!release.available || !release.build || !/^2\.\d+\.\d+$/.test(release.version) || !/^\d+$/.test(release.build) || Number(release.build)<28) return;
  const root = 'https://github.com/thierryc/Plot-It/releases/';
  const tag = release.releaseNotesUrl.slice((root+'tag/').length);
  if (release.releaseNotesUrl !== root+'tag/'+tag ||
      !/^plotit-mcp-v2\.\d+\.\d+(?:-alpha\.\d+)?$/.test(tag) ||
      (tag.includes('-alpha.') ? 'alpha' : 'stable') !== release.channel ||
      tag.split('-alpha.')[0] !== 'plotit-mcp-v'+release.version) return;
  const base = root+'download/'+tag+'/';
  if (release.universalUrl !== base+'PlotIt-MCP-universal.dmg' || release.checksumsUrl !== base+'SHA256SUMS.txt') return;
  const anchor = (text: string, href: string, id: string) => {
    const a = doc.createElement('a');
    a.textContent = text;
    a.href = href;
    a.id = id;
    a.className = 'text-link';
    return a;
  };
  const dmg = anchor('Download V2 for Mac',release.universalUrl,'mac-universal');
  dmg.className = 'button primary';
  dmg.dataset.macRelease = '';
  downloads.prepend(dmg);
  links.append(anchor('Freeware license',base+'LICENSE','mac-license'),
    anchor('Third-party notices',base+'THIRD_PARTY_NOTICES.md','mac-notices'),
    anchor('Checksums',release.checksumsUrl,'mac-checksums'),
    anchor('Release notes',release.releaseNotesUrl,'mac-notes'));
  status.textContent = 'Version '+release.version+' · '+release.channel+' · Build '+release.build+' · Apple Silicon and Intel · macOS 14 or later';
}
