// Browser acceptance for the October 31 extension. Account/inference data is
// synthetic; use an isolated HOME server. No real provider request is made.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright');
const base = process.env.AITOOL_ACCEPTANCE_URL || 'http://127.0.0.1:17860';
assert.ok(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base), 'Use an isolated loopback server');
const out = path.resolve(process.env.AITOOL_ACCEPTANCE_OUT || path.join(root, '.impeccable/review'));
await fs.mkdir(out, { recursive: true });
let executablePath = process.env.AITOOL_ACCEPTANCE_CHROME;
if (!executablePath) {
  const cache = path.join(process.env.HOME, '.cache/ms-playwright');
  for (const name of (await fs.readdir(cache)).filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort().reverse()) {
    const candidate = path.join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell');
    if (await fs.stat(candidate).catch(() => null)) { executablePath = candidate; break; }
  }
}
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
const evidence = [], failures = [], errors = [];
const dict = Object.fromEntries(await Promise.all(['zh', 'zh-TW'].map(async locale => [locale, JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${locale}/dashboard.json`), 'utf8'))])));
const now = new Date().toISOString(), key = 'fixture-client-key';
let finger = { jobs: [], running: false, referenceAvailable: true, clientKeys: [{index:0, display:'••••test'}] }, fingerError = false, loading = false, signedIn = false;
let accountError = false, flowCancelled = false, loginFailed = false, conflict = false;
const record = { id:'synthetic-record', timestamp:now, model:'fixture-model', provider:'fixture-provider', costUsd:0.012, tokens:{inputTokens:100,outputTokens:20,cacheReadTokens:30,cacheCreationTokens:15,cacheCreation1hTokens:5,totalTokens:165}, usageDetails:{cache:{ephemeral_5m_input_tokens:10,ephemeral_1h_input_tokens:5},tools:{web_search_calls:0,mcp_calls:2},media:{prompt_audio:2},image:{size:'1024x1024'},cost:{cost:0.021,is_byok:false},requestedImage:{quality:'high'},iterations:[{type:'tool',input_tokens:20,output_tokens:5}],upstreamServiceTier:'priority',speed:'fast',inferenceGeo:'eu'} };
async function makePage(locale, theme, width) {
  const context = await browser.newContext({ viewport:{width,height:960}, locale:locale==='zh'?'zh-CN':'zh-TW', reducedMotion:'reduce', acceptDownloads:true });
  await context.addInitScript(({locale,theme}) => { localStorage.setItem('tokentracker-locale',locale);localStorage.setItem('tokentracker-theme',theme); }, {locale,theme});
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), p=url.pathname, method=route.request().method();
    if (url.origin !== base) return route.abort();
    const json = data => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    if(p==='/api/proxy/fingerprint') {
      if(loading) await new Promise(resolve=>setTimeout(resolve,1500));
      return fingerError ? route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:'Synthetic reference service unavailable'})}) : json({ok:true,...finger});
    }
    if(p==='/api/proxy/fingerprint/models') return json({ok:true,models:['fixture-model']});
    if(p==='/api/proxy/fingerprint/start') {finger={...finger,running:true,jobs:[{id:'synthetic-job',model:'fixture-model',state:'running',startedAt:now,samples:[],reference:{builtAt:'2026-10-27',sha256:'9ac93e5e580f5bac887f97a20bfae15d0a3ad08c6372e4b3552fce6708078a80'}}]}; return json({ok:true,job:finger.jobs[0]});}
    if(p==='/api/proxy/fingerprint/cancel') {finger.running=false;finger.jobs[0].state='cancelled';return json({ok:true,cancelling:true});}
    if(p==='/api/proxy/fingerprint/reference') return json({ok:true});
    if(p==='/api/cli-sessions/activity') return json({ok:true,fetchedAt:now,sessions:[{app:'claude',sessionId:'synthetic-session-a',project:'/example/project-with-a-long-name-to-check-the-layout',phase:'tool',tool:'Read',lastSeenAt:now,stale:true},{app:'codex',sessionId:'synthetic-session-b',project:'/example/second-project',phase:'completed',tool:null,lastSeenAt:now,stale:false}],errors:[{app:'omp',error:'Synthetic unreadable source'}],truncated:false});
    if(p.startsWith('/api/provider-switch/dsh/accounts')) {
      if(p.endsWith('/login')&&method==='POST') {flowCancelled=false;return json({ok:true,flowId:'synthetic-flow',authUrl:'https://platform.deepseek.com/dsh/authorize?synthetic=1'});}
      if(p.endsWith('/login')&&method==='DELETE') {flowCancelled=true;return json({ok:true});}
      if(p.endsWith('/login')) return json({ok:true,state:loginFailed?'failed':flowCancelled?'cancelled':'waiting',...(loginFailed?{error:'Synthetic authorization expired'}:{})});
      if(method==='DELETE') {signedIn=false;return json({ok:true,signedIn:false});}
      if(p.endsWith('/quota')) return json({ok:true,signedIn:true,profile:{name:'Synthetic account',id:'fixture-id'},wallets:[{currency:'CNY',balance:'12.50'}],bonusWallets:[{currency:'CNY',balance:'1.00'}],...(accountError?{error:'Synthetic balance service unavailable'}:{})});
      return json({ok:true,signedIn,supported:true});
    }
    if(p==='/api/proxy/usage/records') return json({ok:true,total:1,records:[record],stats:{total_requests:1,success_count:1,failure_count:0,canceled_count:0,total_tokens:165,total_cost_usd:0.012,models:[],providers:[]}});
    if(p.startsWith('/api/provider-switch/providers/')&&method==='PUT'&&conflict) return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({ok:false,error:'Synthetic native config changed; reload before saving'})});
    return route.continue();
  });
  return {context,page,t:key=>dict[locale][key],locale,theme,width};
}
async function capture(scene,name) {
  const {page,width,locale,theme}=scene;
  await page.evaluate(()=>document.fonts.ready);
  const metrics = await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,bodyText:document.body.innerText.length,dialogs:document.querySelectorAll('[role="dialog"]').length}));
  assert.ok(metrics.bodyText>100, 'Blank capture');
  assert.ok(metrics.scrollWidth<=width+2,`Document overflow at ${name}: ${metrics.scrollWidth}/${width}`);
  await page.screenshot({path:path.join(out,name+'.png'),fullPage:true,animations:'disabled'});
  evidence.push({name,locale,theme,width,...metrics,synthetic:true});
}
const goto = async (scene,route) => {await scene.page.goto(base+route,{waitUntil:'domcontentloaded'});await scene.page.waitForTimeout(650);};
async function providerTab(scene,key) { await goto(scene,'/provider-switch');await scene.page.getByRole('tab',{name:scene.t(key),exact:true}).click();await scene.page.waitForTimeout(250); }
try {
  const auth=await (await fetch(base+'/api/local-auth')).json();
  // This seed writes only the isolated acceptance server's own registry.
  const create=await fetch(base+'/api/provider-switch/providers',{method:'POST',headers:{'content-type':'application/json','x-tokentracker-local-auth':auth.token},body:JSON.stringify({app:'opencode',name:'Synthetic OpenCode V2',category:'custom',meta:{opencodeConfigFormat:'v2'},settingsConfig:{slotKey:'synthetic-v2',provider:{package:'@opencode/ai/providers/openai-compatible',settings:{baseURL:'https://fixture.example/v1',apiKey:key},models:{'fixture-model':{name:'Fixture model'}}},modelId:'fixture-model'}})});
  assert.ok(create.ok || create.status === 400, await create.text());
  const desktop=await makePage('zh','light',1440);
  await goto(desktop,'/local-tools');await capture(desktop,'desktop');
  await desktop.page.getByRole('button',{name:desktop.t('localtools.models'),exact:true}).click();
  await desktop.page.getByLabel(desktop.t('localtools.model'),{exact:true}).selectOption('fixture-model');
  await desktop.page.getByRole('button',{name:desktop.t('localtools.start'),exact:true}).click();
  await desktop.page.getByRole('button',{name:desktop.t('shared.cancel'),exact:true}).click();
  await desktop.page.getByRole('status').filter({hasText:desktop.t('localtools.state.cancelled')}).waitFor();
  await capture(desktop,'fingerprint-cancelled');
  const download = desktop.page.waitForEvent('download');await desktop.page.getByRole('button',{name:desktop.t('localtools.export'),exact:true}).click();
  const exported=await download;await exported.saveAs(path.join(out,'synthetic-fingerprint-export.json'));
  assert.equal(JSON.parse(await fs.readFile(path.join(out,'synthetic-fingerprint-export.json'),'utf8')).state,'cancelled');
  fingerError=true;await goto(desktop,'/local-tools');await desktop.page.getByRole('button',{name:desktop.t('shared.action.retry'),exact:true}).waitFor();await capture(desktop,'fingerprint-error');
  fingerError=false;loading=true;await desktop.page.getByRole('button',{name:desktop.t('shared.action.retry'),exact:true}).click();await capture(desktop,'fingerprint-loading');loading=false;await desktop.page.waitForTimeout(1700);
  await providerTab(desktop,'pswitch.tab.dsh');await desktop.page.getByRole('button',{name:desktop.t('pswitch.dsh.account.login'),exact:true}).click();await desktop.page.getByText(desktop.t('pswitch.dsh.account.wait'),{exact:true}).waitFor();await capture(desktop,'dsh-waiting');await desktop.page.getByRole('button',{name:desktop.t('shared.cancel'),exact:true}).click();assert.equal(flowCancelled,true);
  loginFailed=true;await desktop.page.getByRole('button',{name:desktop.t('pswitch.dsh.account.login'),exact:true}).click();await desktop.page.getByRole('alert').filter({hasText:desktop.t('pswitch.dsh.account.login_failed')}).waitFor();await desktop.page.waitForTimeout(1700);await desktop.page.getByText('Synthetic authorization expired',{exact:false}).waitFor();await capture(desktop,'dsh-login-failed');loginFailed=false;await desktop.page.getByRole('button',{name:desktop.t('pswitch.dsh.account.login'),exact:true}).click();await desktop.page.getByText(desktop.t('pswitch.dsh.account.wait'),{exact:true}).waitFor();assert.equal(await desktop.page.getByRole('alert').count(),0);await desktop.page.getByRole('button',{name:desktop.t('shared.cancel'),exact:true}).click();
  signedIn=true;await providerTab(desktop,'pswitch.tab.dsh');await desktop.page.getByRole('button',{name:desktop.t('pswitch.dsh.account.balance'),exact:true}).click();await desktop.page.getByText('12.50 CNY',{exact:true}).waitFor();await capture(desktop,'dsh-balance');
  await providerTab(desktop,'pswitch.tab.opencode');await desktop.page.getByRole('button',{name:desktop.t('pswitch.action.edit'),exact:true}).first().click();await desktop.page.getByLabel(desktop.t('pswitch.field.endpoint'),{exact:true}).waitFor();assert.equal(await desktop.page.getByLabel(desktop.t('pswitch.field.endpoint'),{exact:true}).inputValue(),'https://fixture.example/v1');
  conflict=true;await desktop.page.getByRole('button',{name:desktop.t('pswitch.action.save'),exact:true}).click();await desktop.page.getByText('Synthetic native config changed; reload before saving',{exact:false}).waitFor();await capture(desktop,'opencode-v2-conflict');conflict=false;
  await goto(desktop,'/settings');await desktop.page.getByRole('combobox',{name:desktop.t('settings.appearance.accent'),exact:true}).click();await desktop.page.getByRole('option',{name:desktop.t('settings.appearance.accent.blue'),exact:true}).click();assert.equal(await desktop.page.evaluate(()=>document.documentElement.dataset.aitoolAccent),'blue');
  const image = await desktop.page.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=600;canvas.height=400;const ctx=canvas.getContext('2d');ctx.fillStyle='#315b49';ctx.fillRect(0,0,600,400);return canvas.toDataURL('image/png').split(',')[1];});
  await desktop.page.locator('input[type="file"]').setInputFiles({name:'synthetic-wallpaper.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});await desktop.page.getByRole('button',{name:desktop.t('settings.appearance.wallpaper.remove'),exact:true}).waitFor();await capture(desktop,'settings-wallpaper');
  await desktop.page.reload();await desktop.page.getByRole('button',{name:desktop.t('settings.appearance.wallpaper.remove'),exact:true}).waitFor();assert.equal(await desktop.page.evaluate(()=>!!document.querySelector('.aitool-wallpaper-shell')),true);
  const dark=await makePage('zh-TW','dark',1440);await goto(dark,'/local-tools?tab=activity');await capture(dark,'activity-desktop-dark');await goto(dark,'/proxy#requests');await dark.page.getByRole('button',{name:dark.t('proxy.requests.detail.toggle').replace('{{model}}','fixture-model'),exact:true}).first().click();await dark.page.getByRole('region',{name:dark.t('proxy.requests.detail.title'),exact:true}).scrollIntoViewIfNeeded();await dark.page.getByRole('heading',{name:dark.t('proxy.requests.usage.title'),exact:true}).evaluate(el=>el.scrollIntoView({block:'start'}));await capture(dark,'request-details-desktop-dark');
  const mobile=await makePage('zh-TW','dark',390);finger={...finger,running:false,jobs:[{...finger.jobs[0],state:'complete',samples:[{state:'complete'},{state:'complete'},{state:'complete'}],analysis:{results:[{model:'fixture-candidate',display_name:'Synthetic candidate',probability:0.8,score:0.912}]}}]};
  await goto(mobile,'/local-tools');await capture(mobile,'mobile');await mobile.page.getByRole('table').evaluate(el=>el.scrollIntoView({block:'center'}));await capture(mobile,'fingerprint-mobile-results');await goto(mobile,'/settings');await mobile.page.locator('input[type="file"]').setInputFiles({name:'synthetic-prior.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});await mobile.page.getByRole('button',{name:mobile.t('settings.appearance.wallpaper.remove'),exact:true}).waitFor();const priorWallpaper=await mobile.page.locator('.aitool-wallpaper-shell').getAttribute('style');await mobile.page.evaluate(()=>{const original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){if(this.name==='assets')throw new DOMException('Synthetic storage failure','QuotaExceededError');return original.apply(this,args);};});
  await mobile.page.locator('input[type="file"]').setInputFiles({name:'synthetic-wallpaper.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});await mobile.page.getByRole('alert').waitFor();assert.equal(await mobile.page.locator('.aitool-wallpaper-shell').getAttribute('style'),priorWallpaper);await capture(mobile,'settings-mobile-storage-error');
  await providerTab(mobile,'pswitch.tab.dsh');await mobile.page.getByRole('button',{name:mobile.t('pswitch.dsh.account.logout'),exact:true}).click();await capture(mobile,'dsh-mobile-logout');await mobile.page.getByRole('dialog').getByRole('button',{name:mobile.t('shared.cancel'),exact:true}).click();assert.equal(signedIn,true);
  const lightMobile=await makePage('zh','light',390);await goto(lightMobile,'/local-tools?tab=activity');await capture(lightMobile,'activity-mobile-light');await providerTab(lightMobile,'pswitch.mcp.tab');await lightMobile.page.getByRole('button',{name:lightMobile.t('pswitch.mcp.add'),exact:true}).click();await lightMobile.page.getByLabel(lightMobile.t('pswitch.mcp.mode.title'),{exact:true}).selectOption('direct');await lightMobile.page.getByLabel(lightMobile.t('pswitch.mcp.mode.title'),{exact:true}).evaluate(el=>el.scrollIntoView({block:'center'}));await capture(lightMobile,'mcp-direct-mobile');
  await goto(lightMobile,'/proxy#requests');await lightMobile.page.getByRole('button',{name:lightMobile.t('proxy.requests.detail.toggle').replace('{{model}}','fixture-model'),exact:true}).first().click();await lightMobile.page.getByRole('region',{name:lightMobile.t('proxy.requests.detail.title'),exact:true}).scrollIntoViewIfNeeded();await lightMobile.page.getByRole('heading',{name:lightMobile.t('proxy.requests.usage.title'),exact:true}).evaluate(el=>el.scrollIntoView({block:'start'}));await capture(lightMobile,'request-details-mobile-light');
  assert.deepEqual(errors,[], 'Browser runtime errors');
} catch(error) { failures.push(error.stack); }
finally {await browser.close();await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify({base,evidence,failures,errors,synthetic:true},null,2)+'\n');}
console.log(JSON.stringify({captures:evidence.length,failures,errors},null,2));
if(failures.length)process.exitCode=1;
