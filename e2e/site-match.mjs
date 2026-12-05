// Exercise the exported marketing site without creating school records.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const root = resolve('web/next-build');
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  let file = resolve(root, '.' + pathname);
  if (pathname.endsWith('/')) file = resolve(file, 'index.html');
  if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  try { const data = await readFile(file); res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' }).end(data); }
  catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(4187, '127.0.0.1', r));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  const errors=[]; page.on('pageerror', e => errors.push(e.message));
  await mkdir('/tmp/site-match', { recursive: true });
  const axe = await readFile('node_modules/axe-core/axe.min.js', 'utf8');
  for (const width of [375, 768, 1440]) {
    await page.setViewport({width,height:1000,deviceScaleFactor:1});
    await page.goto('http://127.0.0.1:4187/', {waitUntil:'networkidle0'});
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
    await page.screenshot({path:`/tmp/site-match/initial-${width}.png`,fullPage:true});
    assert.equal(await page.$eval('html', e=>e.scrollWidth<=innerWidth),true,`overflow at ${width}`);
    assert.equal(await page.$$eval('h1',e=>e.length),1);
    await page.$$eval('img',items=>Promise.all(items.map(i=>{i.loading='eager';return i.complete?Promise.resolve():new Promise(r=>{i.onload=r;i.onerror=r;});})));
    assert.equal(await page.$$eval('img',items=>items.filter(i=>i.naturalWidth===0).length),0,`missing image at ${width}`);
    await page.click('#or-tour-t-fees');
    assert.equal(await page.$eval('#or-tour-p-fees',e=>!e.hidden),true);
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.$eval('#or-tour-t-import',e=>e.getAttribute('aria-selected')),'true');
    await page.click('#or-wf-t-2');
    assert.equal(await page.$eval('#or-wf-p-2',e=>!e.hidden),true);
    await page.click('.sk-install-tabs button:nth-child(2)');
    await page.waitForFunction(()=>document.querySelector('.sk-install [data-state=active][role=tabpanel]')?.textContent.includes('git clone'));
    assert.equal(await page.$eval('.sk-install [data-state="active"][role="tabpanel"]',e=>e.textContent.includes('git clone')),true);
    if(width<960){await page.click('.family-mobile-menu summary');assert.equal(await page.$eval('.family-mobile-menu',e=>e.open),true);await page.click('.family-mobile-menu summary');}
    await page.addScriptTag({content:axe});
    const violations=await page.evaluate(async()=> (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}})).violations.map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target)})));
    assert.deepEqual(violations,[],JSON.stringify(violations));
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:`/tmp/site-match/home-${width}.png`,fullPage:true});
    console.log(`PASS ${width}px: no overflow, images, tabs, keyboard, menu and axe`);
  }
  for(const route of ['/features/','/get-started/','/docs/','/compare/','/about/','/contact/','/screenshots/','/privacy/']){
    const response=await page.goto('http://127.0.0.1:4187'+route,{waitUntil:'networkidle0'});assert.equal(response.status(),200,route);
    assert.equal(await page.$eval('html',e=>e.scrollWidth<=innerWidth),true,route+' overflow');
  }
  assert.deepEqual(errors,[]);
} finally {await browser.close();server.close();}
