import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';
import { showMacRelease } from '../site/macos/release-view';
const root='https://github.com/thierryc/Plot-It/releases/';
const tag='plotit-mcp-v2.0.1-alpha.1';
const base=root+'download/'+tag+'/';
const v2={version:'2.0.1',build:'30',channel:'alpha',available:true,appleSiliconUrl:'',
  releaseNotesUrl:root+'tag/'+tag,universalUrl:base+'PlotIt-MCP-universal.dmg',checksumsUrl:base+'SHA256SUMS.txt'};

it('preserves historical V1, labels freeware and advertises V2 only after matching public metadata',()=>{
  const page=new JSDOM(readFileSync('site/macos/index.html','utf8'));
  const doc=page.window.document;
  const old=doc.querySelector('#historic-v1 a[href$=".dmg"]')?.getAttribute('href');
  expect(old).toContain('plotit-mcp-v0.1.2-alpha.1/');
  for(const release of [v2,v2,{...v2,available:false},{...v2,build:'27',version:'0.1.2'},{...v2,universalUrl:'https://other.example/app.dmg'}]){
    showMacRelease(doc,release);
    expect(doc.querySelector('#historic-v1 a[href$=".dmg"]')?.getAttribute('href')).toBe(old);
    expect(doc.querySelectorAll('#mac-downloads a[data-open-app]')).toHaveLength(1);
    if(release===v2){
      expect(doc.querySelectorAll('#mac-universal')).toHaveLength(1);
      expect(doc.querySelector('#mac-universal')?.getAttribute('href')).toBe(v2.universalUrl);
      expect(doc.querySelector('#mac-license')?.getAttribute('href')).toBe(base+'LICENSE');
      expect(doc.querySelector('#mac-notices')?.getAttribute('href')).toBe(base+'THIRD_PARTY_NOTICES.md');
      expect(doc.querySelector('#mac-release-status')?.textContent).toContain('Build 30');
    }else{
      expect(doc.querySelector('#mac-universal')).toBeNull();
      expect(doc.querySelector('#mac-release-links a')).toBeNull();
    }
  }
  page.window.close();
});
