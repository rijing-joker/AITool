// November 3 UI acceptance. Every credential and upstream response is synthetic.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = createRequire(path.join(root, 'dashboard/package.json'))('playwright');
const base = process.env.AITOOL_ACCEPTANCE_URL || 'http://127.0.0.1:17862';
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const out = path.resolve(process.env.AITOOL_ACCEPTANCE_OUT || path.join(root, '.impeccable/review/20261103'));
await fs.mkdir(out, { recursive: true });
let executablePath = process.env.AITOOL_ACCEPTANCE_CHROME;
if (!executablePath) for (const name of (await fs.readdir(path.join(process.env.HOME, '.cache/ms-playwright'))).filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort().reverse()) {
  const file = path.join(process.env.HOME, '.cache/ms-playwright', name, 'chrome-headless-shell-linux64/chrome-headless-shell');
  if (await fs.stat(file).catch(() => null)) { executablePath = file; break; }
}
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
const dict = Object.fromEntries(await Promise.all(['zh','zh-TW'].map(async loc => [loc, {...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${loc}/core.json`))), ...JSON.parse(await fs.readFile(path.join(root, `dashboard/src/content/i18n/${loc}/dashboard.json`)))}])));
let routingVersion = 1;
let phase = 'ready', conflict = false, envConflict = false, routingConflict = false, saves = [], captures = [], errors = [], failures = [];
const nativePath = '/synthetic-home/.zcode/v2/provider_config.json';
const original = JSON.stringify({schemaVersion:1,config:{modelConfigRules:{providerModelRules:[{providerId:'fixture',modelId:'fixture-model',config:{properties:{contextWindow:200000},optionSpecs:{maxOutputTokens:{max:8192}}}}]}}},null,2);
let native = {ok:true,supported:true,revision:'native-v1',files:[{id:'catalog',path:nativePath,content:original}]};
let environments = {ok:true,roots:{},apps:['claude','codex','gemini','opencode','pi','kimi','zcode'],revision:'env-v1'};
let groups = [{name:'Synthetic Codex',priority:5,'base-url':'https://fixture.example/v1','connection-pool':{enabled:true,'idle-conn-timeout':'300s','max-idle-conns-per-host':2},keys:[{'api-key':'synthetic-key-A',priority:9,weight:1},{'api-key':'synthetic-key-B','connection-pool':{'max-idle-conns-per-host':4}}],models:[{name:'fixture-model',alias:'fixture-model'}]}];
let credentials = [{id:'same.json',name:'same.json',auth_index:'A',provider:'codex',type:'codex',email:'fixture-A@example.invalid',status:'active',disabled:false,tags:['team'],tagIdentity:'identity-A'},{id:'same.json',name:'same.json',auth_index:'B',provider:'codex',type:'codex',email:'fixture-B@example.invalid',status:'active',disabled:false,tags:[],tagIdentity:'identity-B'}];
const now = new Date().toISOString(), records = [{id:'fixture-record',timestamp:now,provider:'codex',model:'fixture-model',source_hash:crypto.createHash('sha256').update('synthetic-key-A').digest('hex'),failed:false,tokens:{inputTokens:7,totalTokens:7}}];
async function scene(locale, theme, width) {
  const context = await browser.newContext({viewport:{width,height:960},locale:locale==='zh'?'zh-CN':'zh-TW',reducedMotion:'reduce'});
  await context.addInitScript(({locale,theme})=>{localStorage.setItem('tokentracker-locale',locale);localStorage.setItem('tokentracker-theme',theme);},{locale,theme});
  const page = await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*', async route => {
    const req=route.request(),url=new URL(req.url()),p=url.pathname,method=req.method();
    const json=(value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
    if(url.origin!==base) {
      if(p.endsWith('/api/v2/status.json'))return json({status:{indicator:'none',description:'Synthetic operational'}});
      if(p.endsWith('/summary.json'))return json({page:{status:'UP'},activeIncidents:[]});
      if(p.endsWith('/incidents.json'))return json([]);
      return route.abort();
    }
    if(p==='/api/health')return json({ok:true,initialization:{phase}});
    if(p==='/api/provider-switch/environments') {
      if(method==='PUT'){if(envConflict)return json({ok:false,code:'NATIVE_CONFIG_CONFLICT',error:'Configuration environment changed; reload before selecting'},409);const body=req.postDataJSON();if(body.directory&&!body.directory.startsWith('/'))return json({ok:false,code:'NATIVE_DIRECTORY_ABSOLUTE',error:'Configuration directory must be an absolute path on this host'},400);environments={...environments,revision:'env-v2',roots:{...environments.roots,[body.app]:body.directory}};saves.push({type:'environment',...body});}
      return json(environments);
    }
    if(p==='/api/provider-switch/zcode/native') {
      if(method==='PUT'){if(conflict)return json({ok:false,code:'NATIVE_CONFIG_CONFLICT',error:'ZCode configuration changed; reload before saving'},409);const body=req.postDataJSON();const catalog=body.files.find(file=>file.id==='catalog');if(catalog&&JSON.parse(catalog.content).config.modelConfigRules.providerModelRules.some(rule=>rule.config.optionSpecs?.maxOutputTokens?.max===0))return json({ok:false,code:'NATIVE_OUTPUT_BUDGET',error:'Invalid native output budget'},400);saves.push({type:'native',...body});native={...native,files:req.postDataJSON().files,revision:'native-v2',recovery:'/synthetic-home/.aitool/provider-switch/native-recovery/zcode-fixture/manifest.json'};}
      if(method==='POST'){native={...native,revision:'native-v3',files:[{id:'catalog',path:nativePath,content:original}]};}
      return json(native);
    }
    if(p==='/api/proxy/status')return json({ok:true,core:{installed:true,running:true,port:8318,version:'8.0.53'},bridge:{connected:true}});
    if(p==='/api/proxy/management-request') {
      const request=req.postDataJSON().request;
      let value={};
      if(['/auth-files','/credentials'].includes(request.path))value={files:credentials,observed_at:now};
      else if(request.path.startsWith('/config/api-keys/')){
        if(request.method!=='GET'){
          if(routingConflict){routingConflict=false;groups=groups.map(group=>({...group,priority:8,models:[...group.models,{name:'fixture-remote-model',alias:'fixture-remote-model'}],'connection-pool':{...group['connection-pool'],'idle-conn-timeout':'420s'}}));routingVersion++;return json({ok:false,error:'PROXY_CONFIG_CONFLICT'},412);}
          if(request.ifMatch!==`"synthetic-etag-${routingVersion}"`)return json({ok:false,error:'PROXY_CONFIG_CONFLICT'},412);
          saves.push({type:'groups',...request});groups=request.body;routingVersion++;
        }
        value=request.path.endsWith('/codex')?groups:[];
      } else if(request.path==='/config')value={};
      else if(request.path.includes('api-key'))value=[];
      return json({ok:true,value,etag:`"synthetic-etag-${routingVersion}"`});
    }
    if(p==='/api/proxy/credential-tags') {
      const body=req.postDataJSON();saves.push({type:'tags',...body});credentials=credentials.map(row=>body.selections.some(s=>s.authIndex===row.auth_index)?{...row,tags:body.tags}:row);return json({ok:true});
    }
    if(p==='/api/proxy/usage/records')return json({ok:true,total:records.length,records});
    if(p==='/api/deepseek-status')return json({status:{indicator:'none',description:'Synthetic operational'},page:{name:'DeepSeek'}});
    if(p==='/api/opencode-status')return json({error:'Synthetic status unavailable'},503);
    if(p==='/api/proxy/fingerprint')return json({ok:true,capabilities:{accountPin:false},jobs:[],running:false,referenceAvailable:true,clientKeys:[]});
    if(p.startsWith('/api/proxy/provider-remarks'))return json({ok:true,remarks:{}});
    return route.continue();
  });
  return {page,context,width,locale,theme,t:key=>dict[locale][key]};
}
async function targets(locator){for(const element of await locator.all()){const bounds=await element.boundingBox();assert.ok(bounds&&bounds.height>=40,`target height: ${bounds?.height}`);}}
async function go(s,url){await s.page.goto(base+url,{waitUntil:'domcontentloaded'});await s.page.waitForTimeout(450);}
async function capture(s,name){await s.page.evaluate(()=>document.fonts.ready);await s.page.evaluate(()=>window.scrollTo(0,0));const metrics=await s.page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,textLength:document.body.innerText.length}));assert.ok(metrics.textLength>100);assert.ok(metrics.scrollWidth<=s.width+2,`${name}: ${metrics.scrollWidth}/${s.width}`);await s.page.screenshot({path:path.join(out,name+'.png'),fullPage:true,animations:'disabled'});captures.push({name,width:s.width,locale:s.locale,theme:s.theme,...metrics});}
try {
  const desktop=await scene('zh','light',1440);phase='initializing';await go(desktop,'/local-tools?tab=zcode');await desktop.page.getByText(desktop.t('startup.initializing'),{exact:true}).waitFor();await capture(desktop,'startup-desktop');phase='ready';
  await go(desktop,'/local-tools?tab=zcode');await desktop.page.getByLabel('catalog',{exact:true}).fill(original.replace('8192','1024'));conflict=true;
  await desktop.page.getByRole('button',{name:desktop.t('shared.action.save'),exact:true}).last().click();await desktop.page.getByText(desktop.t('native_config.conflict'),{exact:true}).waitFor();assert.match(await desktop.page.getByLabel('catalog').inputValue(),/1024/);await capture(desktop,'native-conflict-desktop');conflict=false;
  await desktop.page.getByRole('button',{name:desktop.t('shared.action.save'),exact:true}).last().click();await desktop.page.getByRole('button',{name:desktop.t('zcode_native.restore'),exact:true}).waitFor();await desktop.page.getByRole('button',{name:desktop.t('zcode_native.restore'),exact:true}).click();await desktop.page.waitForTimeout(150);assert.equal(await desktop.page.getByLabel('catalog').inputValue(),original);
  await desktop.page.getByText(desktop.t('config_directory.title'),{exact:true}).click();await desktop.page.getByLabel(desktop.t('config_directory.app'),{exact:true}).selectOption('zcode');await desktop.page.getByLabel(desktop.t('config_directory.path'),{exact:true}).fill('/synthetic-wsl-home/.zcode/v2');envConflict=true;
  await desktop.page.getByRole('button',{name:desktop.t('shared.action.save'),exact:true}).first().click();await desktop.page.getByText(desktop.t('native_config.conflict'),{exact:true}).waitFor();await capture(desktop,'environment-conflict-desktop');envConflict=false;
  await desktop.page.getByRole('button',{name:desktop.t('shared.action.save'),exact:true}).first().click();await desktop.page.waitForTimeout(150);
  await go(desktop,'/proxy#upstreams');await desktop.page.getByRole('button',{name:/Codex/}).first().click();await desktop.page.getByText(desktop.t('routing_ladder.title'),{exact:true}).click();await desktop.page.waitForTimeout(250);await capture(desktop,'desktop');
  const priority=desktop.page.locator('details').filter({hasText:desktop.t('routing_ladder.title')}).locator('input').first();await priority.fill('12');await priority.blur();routingConflict=true;
  await desktop.page.locator('details').filter({hasText:desktop.t('routing_ladder.title')}).getByRole('button',{name:desktop.t('shared.action.save'),exact:true}).click();await desktop.page.getByRole('alert').waitFor();await capture(desktop,'routing-conflict-desktop');
  await desktop.page.locator('details').filter({hasText:desktop.t('routing_ladder.title')}).getByRole('button',{name:desktop.t('routing_ladder.reload_keep'),exact:true}).click();await desktop.page.getByText(desktop.t('routing_ladder.reloaded'),{exact:true}).waitFor();assert.equal(await priority.inputValue(),'12');await capture(desktop,'routing-reloaded-desktop');
  await desktop.page.locator('details').filter({hasText:desktop.t('routing_ladder.title')}).getByRole('button',{name:desktop.t('shared.action.save'),exact:true}).click();await desktop.page.waitForTimeout(150);const groupSave=saves.filter(row=>row.type==='groups').at(-1);assert.equal(groupSave.body[0].priority,12);assert.equal(groupSave.ifMatch,'"synthetic-etag-2"');assert.ok(groupSave.body[0].models.some(row=>row.name==='fixture-remote-model'));assert.equal(groupSave.body[0]['connection-pool']['idle-conn-timeout'],'420s');
  await go(desktop,'/proxy#providers');await desktop.page.getByText('same.json',{exact:true}).first().waitFor();await desktop.page.getByRole('button',{name:desktop.t('proxy.creds.batch.selectVisible'),exact:true}).click();await desktop.page.getByLabel(desktop.t('proxy.creds.tags.edit'),{exact:true}).fill('team, review');await desktop.page.getByRole('button',{name:desktop.t('proxy.creds.tags.apply'),exact:true}).click();await desktop.page.waitForTimeout(200);await capture(desktop,'tags-desktop');assert.equal(saves.filter(row=>row.type==='tags').at(-1).selections.length,2);
  const mobile=await scene('zh-TW','dark',390);await go(mobile,'/local-tools?tab=zcode');await mobile.page.getByText(mobile.t('config_directory.title'),{exact:true}).click();
  const directory=mobile.page.locator('details').filter({hasText:mobile.t('config_directory.title')});
  const directoryBounds=await directory.boundingBox(),pathBounds=await mobile.page.getByLabel(mobile.t('config_directory.path'),{exact:true}).boundingBox(),saveBounds=await directory.getByRole('button',{name:mobile.t('shared.action.save'),exact:true}).boundingBox();
  assert.ok(pathBounds.x>=directoryBounds.x&&pathBounds.x+pathBounds.width<=directoryBounds.x+directoryBounds.width);
  assert.ok(pathBounds.y+pathBounds.height<=saveBounds.y,'mobile path and save must not overlap');
  await capture(mobile,'mobile');
  await go(mobile,'/proxy#providers');await mobile.page.getByLabel(mobile.t('proxy.creds.tags.filter'),{exact:true}).selectOption('team');await targets(mobile.page.getByLabel(mobile.t('proxy.creds.tags.filter'),{exact:true}));await targets(mobile.page.getByLabel(mobile.t('proxy.creds.tags.edit'),{exact:true}));await targets(mobile.page.getByRole('button',{name:mobile.t('proxy.creds.tags.apply'),exact:true}));await capture(mobile,'tags-mobile-dark');
  await go(mobile,'/service-status');await mobile.page.locator('a[href="https://status.opencode.ai"]').waitFor();await capture(mobile,'status-mobile-dark');
  const dark=await scene('zh-TW','dark',1440);await go(dark,'/proxy#upstreams');await dark.page.getByRole('button',{name:/Codex/}).first().click();await dark.page.getByRole('button',{name:dark.t('proxy.upstream.common.edit'),exact:true}).first().click();await dark.page.getByText(dark.t('proxy.pool.title'),{exact:true}).first().waitFor();await capture(dark,'pool-desktop-dark');
  const key=dark.page.getByRole('region',{name:dark.t('proxy.upstream.groups.keys'),exact:true}).locator(':scope > fieldset').nth(1);
  await key.locator('details > summary').first().click();await key.getByText(dark.t('proxy.pool.title'),{exact:true}).scrollIntoViewIfNeeded();await capture(dark,'pool-key-desktop-dark');
  await go(mobile,'/proxy#upstreams');await mobile.page.getByRole('button',{name:/Codex/}).first().click();await mobile.page.getByText(mobile.t('routing_ladder.title'),{exact:true}).click();await targets(mobile.page.locator('details').filter({hasText:mobile.t('routing_ladder.title')}).locator('input'));await targets(mobile.page.locator('details').filter({hasText:mobile.t('routing_ladder.title')}).getByRole('button'));await capture(mobile,'routing-mobile-dark');
  await mobile.page.getByRole('button',{name:mobile.t('proxy.upstream.common.edit'),exact:true}).first().click();await mobile.page.getByText(mobile.t('proxy.pool.title'),{exact:true}).first().waitFor();await capture(mobile,'pool-mobile-dark');
  const light=await scene('zh','light',390);await go(light,'/dashboard');await light.page.getByText(light.t('data_scope.label'),{exact:true}).waitFor();await targets(light.page.locator('label').filter({hasText:light.t('data_scope.label')}).getByRole('combobox'));await capture(light,'scope-mobile-light');
  await go(mobile,'/local-tools?tab=zcode');await mobile.page.getByLabel('catalog',{exact:true}).fill(original.replace('8192','2048'));conflict=true;await mobile.page.getByRole('button',{name:mobile.t('shared.action.save'),exact:true}).last().click();await mobile.page.getByText(mobile.t('native_config.conflict'),{exact:true}).waitFor();await capture(mobile,'native-conflict-mobile-dark');conflict=false;
  await go(light,'/local-tools?tab=zcode');await light.page.getByLabel('catalog',{exact:true}).fill(original.replace('8192','0'));await light.page.getByRole('button',{name:light.t('shared.action.save'),exact:true}).last().click();await light.page.getByText(light.t('zcode_native.output_budget'),{exact:true}).waitFor();await capture(light,'native-validation-mobile-light');
  await light.page.getByRole('button',{name:light.t('shared.action.reload'),exact:true}).last().click();await light.page.getByText(light.t('config_directory.title'),{exact:true}).click();await light.page.getByLabel(light.t('config_directory.path'),{exact:true}).fill('relative');await light.page.getByRole('button',{name:light.t('shared.action.save'),exact:true}).first().click();await light.page.getByText(light.t('config_directory.absolute'),{exact:true}).waitFor();await capture(light,'environment-validation-mobile-light');
  assert.deepEqual(errors,[]);
}catch(error){failures.push(error.stack);}
finally{await browser.close();await fs.writeFile(path.join(out,'ui-acceptance.json'),JSON.stringify({synthetic:true,base,captures,failures,errors,saves},null,2)+'\n');}
console.log(JSON.stringify({captures:captures.length,failures,errors}));if(failures.length)process.exitCode=1;
