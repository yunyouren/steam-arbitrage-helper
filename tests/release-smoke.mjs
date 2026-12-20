// Windows only. Exercise the actual built EXE, with a private WebView profile and
// synthetic ledger. Never run against a regular app process or Steam's debugger.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm, rmdir } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [binary, version] = process.argv.slice(2);
assert(binary && version && process.platform === "win32", "Usage on Windows: node tests/release-smoke.mjs EXE VERSION");
assert(typeof WebSocket === "function", "Release smoke test requires Node 22 or newer");

async function waitFor(label, check, timeout = 12000, diagnostics = () => "") {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(label + " timed out " + diagnostics());
}

async function freeLoopbackPort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((ok, fail) => server.close(error => error ? fail(error) : ok()));
  return port;
}

const temp = await mkdtemp(join(tmpdir(), "steam-helper-release-"));
let child;
let ws;
try {
  const port = await freeLoopbackPort();
  const origin = "http://127.0.0.1:" + port;
  const appUrl = "http://tauri.localhost/";
  child = spawn(resolve(binary), ["--isolated-preview", "--release-smoke"], {
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...process.env,
      TEMP: temp,
      TMP: temp,
      WEBVIEW2_USER_DATA_FOLDER: join(temp, "webview"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port,
    },
  });
  await once(child, "spawn");
  const stateDir = join(temp, "steam-helper-preview-" + child.pid);
  const statePath = join(stateDir, "state.json");
  const blockedStage = join(stateDir, "state.new.tmp");

  const target = await waitFor("Own packaged WebView", async () => {
    assert.equal(child.exitCode, null, "Packaged EXE exited during startup");
    try {
      const response = await fetch(origin + "/json/list", { signal: AbortSignal.timeout(1500) });
      return (await response.json()).find(page => page.type === "page" && page.url === appUrl);
    } catch {
      return false;
    }
  }, 30000);
  const socket = new URL(target.webSocketDebuggerUrl);
  assert.equal(socket.host, new URL(origin).host);
  assert.equal(socket.protocol, "ws:");
  assert.equal(socket.pathname, "/devtools/page/" + target.id);
  ws = new WebSocket(socket);
  await waitFor("Own WebView debugger connection", () => ws.readyState === WebSocket.OPEN);
  let serial = 0;
  const inflight = new Map();
  ws.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    inflight.get(msg.id)?.(msg);
  });
  async function run(fn, arg = null) {
    const id = ++serial;
    const msg = await new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        inflight.delete(id);
        fail(new Error("WebView evaluation timed out"));
      }, 5000);
      inflight.set(id, result => {
        clearTimeout(timer);
        inflight.delete(id);
        ok(result);
      });
      ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: {
        expression: "(" + fn + ")(" + JSON.stringify(arg) + ")",
        returnByValue: true, awaitPromise: true,
      } }));
    });
    if (msg.error || msg.result?.exceptionDetails) {
      throw new Error(JSON.stringify(msg.error ?? msg.result.exceptionDetails));
    }
    return msg.result.result.value;
  }
  const bodyHas = (label) => run(text => document.body.innerText.includes(text), label);
  const visibleText = (label) => waitFor("Visible " + label, () => bodyHas(label));
  const click = (label) => run(text => {
    const root = document.querySelector("dialog[open]") ?? document;
    const button = [...root.querySelectorAll("button")].find(b => b.getClientRects().length && b.textContent.trim() === text);
    if (!button || button.disabled) throw new Error("No enabled button: " + text);
    button.click();
  }, label);
  await waitFor("Home rendered", () => run(v =>
    !!window.__TAURI_INTERNALS__ && !!document.querySelector("#root > div")
      && !!document.querySelector("main h2") && document.querySelector("aside").innerText.includes("v" + v), version
  ), 20000);

  await visibleText("持仓成本");
  assert.equal(await run(()=>document.querySelector('aside [aria-current="page"] span').textContent.trim()), "持仓与监控");
  assert.equal(await run(()=>/资产总览|交易复盘|界面语言|分币种台账/.test(document.querySelector("aside").innerText)),false);
  await click("更多筛选");
  const setVolume = value => run(v => {
    const input = document.querySelector('.watch-view input[placeholder="不限"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,v);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  },value);
  await setVolume("5000");
  await click("今日解冻");
  await visibleText("今天没有即将解冻的持仓。");
  await click("待补行情1");
  await visibleText("未关联行情的持仓");
  await click("清空筛选");
  assert.equal(await run(()=>document.querySelector('.watch-view input[placeholder="不限"]').value),"5000");
  await setVolume("");
  await click("收起筛选");
  await click("全部");
  await click("挂刀排行");
  const guest = await run(() => window.__TAURI_INTERNALS__.invoke("csqaq_credential_status"));
  assert.deepEqual(guest, {enabled:false,remembered:false,can_remember:false,storage_error:null},
    "The packaged isolated preview must not read real credentials");
  const unsupportedLink = await run(() => window.__TAURI_INTERNALS__.invoke("cmd_open_csqaq_page",
    {url:"https://csqaq.com/?extra=1"}).then(() => "opened", String));
  assert.equal(unsupportedLink, "不支持的 CSQAQ 页面");
  assert.equal(await run(() => !!document.querySelector('.market-view input[type="password"]')),false);
  await click("CSQAQ 设置");
  await visibleText("在此电脑记住令牌");
  assert(await run(() => document.activeElement === document.querySelector("dialog[open] #csqaq-token")));
  await click("保存并启用");
  await visibleText("请输入 CSQAQ API 令牌");
  await click("关闭");
  assert.equal(await run(() => !!document.querySelector("#csqaq-token")),false);

  const entryScripts = await run(() => performance.getEntriesByType("resource").map(e=>e.name));
  assert(!entryScripts.some(url=>/\/(PluginsView|CalculatorView|MarketDetail|CsqaqHistory)-/.test(url)),
    "Heavy panels must not load before they are opened");

  await click("Steam 扩展管理");
  await visibleText("打开 Steam 扩展页");
  await visibleText("陪读蛙");
  await visibleText("Steam Buff");
  assert.equal(await bodyHas("PopUp 翻译"), false);
  assert.equal(await bodyHas("uBlock Origin Lite"), false);
  await waitFor("Bundled extension icons", () => run(() => {
    const icons = [...document.querySelectorAll('img[src^="/extension-icons/"]')];
    return icons.length === 10 && icons.every(icon => icon.naturalWidth > 0 && icon.naturalHeight > 0);
  }));
  await click("挂刀精选");
  await visibleText("在 Steam 打开所选 (6)");
  assert.deepEqual(await run(() => [...document.querySelectorAll("label")]
    .filter(label => label.querySelector('img[src^="/extension-icons/"]') && label.querySelector("input:checked"))
    .map(label => label.textContent.trim())), [
    "SteamDB", "Augmented Steam", "Steam Inventory Helper (SIH)", "Steam Buff", "PY查价助手", "陪读蛙",
  ]);
  assert.equal(await run(() => [...document.querySelectorAll("label")].some(label =>
    label.textContent.trim() === "PY查价助手" && label.querySelector("input:checked") &&
    label.querySelector('img[src="/extension-icons/aeapdkmgpgihkiebomafllebjbjpmfok.png"]')
  )), true);
  await click("全选");
  await visibleText("在 Steam 打开所选 (10)");
  await click("清空");
  assert.equal(await bodyHas("Steam 内置浏览器快捷直达"),false);
  await click("挂刀计算器");
  await visibleText("第三方购入平台");
  const calculatorInputs = fields => run(values => {
    for(const [label,value] of Object.entries(values)) {
      const input = document.querySelector('input[aria-label="'+label+'"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    }
  }, fields);
  await calculatorInputs({"买入单价":"4.43","已购数量":"16","预计寄售价":"8.01","最高求购价":"7.92"});
  for(const value of ["¥70.88","¥111.68","¥110.24","¥1.44","6.35 折","6.43 折"]) await visibleText(value);
  await calculatorInputs({"已购数量":"1.5"});
  await visibleText("请输入有效的正整数数量");
  assert.equal(await bodyHas("¥111.68"),false);
  await calculatorInputs({"已购数量":"16"});
  await run(()=>[...document.querySelectorAll("summary")].find(s=>s.textContent==="目标余额预算反推").click());
  await visibleText("¥234.00");
  await calculatorInputs({"预期折扣（折）":"8.25"});
  await visibleText("¥247.50");
  console.log("Calculator batch amounts, relative proceeds, units and budget pass.");
  assert.equal(await run(()=>/压力测试|建议拆分/.test(document.body.innerText)),false);
  await click("持仓与监控");
  await visibleText("最近解冻");
  await click("管理台账");
  await visibleText("Release Smoke Legacy CNY");
  await visibleText("发行商费率 10%");
  assert.equal(await bodyHas("Release Smoke Other Currency"), false);
  console.log("Packaged home, Steam extension management, and legacy ledger render.");

  const legacy = await readFile(statePath, "utf8");
  await click("手动记一笔");
  await visibleText("手动记录一笔挂刀");
  assert.deepEqual(await run(() => ["实际购入总价","预期 Steam 卖价"].map(
    name => document.querySelector('input[aria-label="' + name + '"]').value
  )), ["", ""]);
  assert(await run(() => !!document.querySelector('input[aria-label="实际买入时间"]').value));
  await click("手动记一笔");
  assert.equal(await readFile(statePath, "utf8"), legacy);
  console.log("Opening the manual ledger form leaves prices blank and existing records untouched.");

  await mkdir(blockedStage);
  await run(() => {
    const status = document.querySelector('select[aria-label="Release Smoke Legacy CNY 状态"]');
    status.value = "sold";
    status.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await visibleText("记录成交 · Release Smoke Legacy CNY");
  await run(() => {
    for (const [name, value] of Object.entries({qty:"1", price:"20", net:"17", at:"2024-01-01T12:00"}))
      document.querySelector('input[name="' + name + '"]').value = value;
  });
  await click("确认成交");
  await visibleText("成交未保存");
  assert.equal(await bodyHas("已记录成交"), false);
  assert.equal(await run(() => document.querySelector('input[name="qty"]').value), "1");
  assert.equal(await readFile(statePath, "utf8"), legacy);
  await rmdir(blockedStage);
  await click("确认成交");
  await visibleText("已记录成交");
  await visibleText("卖出总价 ¥20.00");
  await visibleText("总到账 ¥17.00");
  assert.equal(await run(() => document.querySelector('input[name="qty"]') === null), true);
  const afterSale = await readFile(statePath, "utf8");
  const backups = await run(()=>window.__TAURI_INTERNALS__.invoke("ledger_backups"));
  assert(backups.some(n=>n.endsWith("-daily.json")) && backups.some(n=>n.includes("-edit-")));
  const before = await run(name=>window.__TAURI_INTERNALS__.invoke("read_ledger_backup",{name}),backups.find(n=>n.endsWith("-daily.json")));
  assert.equal(before.find(i=>i.id==="old-cny").quantity,3);
  const rows = JSON.parse(afterSale).ledger;
  assert.equal(rows.length, 3);
  assert.equal(rows.find(row => row.id === "old-cny").quantity, 2);
  const sold = rows.filter(row => row.status === "sold");
  assert.equal(sold.length, 1);
  assert.equal(sold[0].quantity, 1);
  assert.equal(sold[0].sold_net_received, 17);
  assert.equal(JSON.stringify(JSON.parse(await readFile(statePath + ".bak", "utf8"))), JSON.stringify(JSON.parse(legacy)));

  await click("已出售与复盘");
  await visibleText("成交折扣");
  const summaryValues = await run(()=>[...document.querySelectorAll("main dl.watch-summary dd")]
    .filter(el=>el.getClientRects().length).map(el=>el.innerText));
  assert.deepEqual(summaryValues.slice(0,4),["¥10.00","¥20.00","¥17.00","5.88 折"]);
  assert.match(summaryValues[4],/天/);
  await click("按平台");
  await visibleText("购入平台");
  await click("按饰品");
  assert(await run(()=>document.querySelector(".sales-review tbody").innerText.includes("5.88 折")));
  const selectPeriod = value=>run(v=>{
    const select=document.querySelector('select[aria-label="成交时间范围"]');
    select.value=v;
    select.dispatchEvent(new Event("change",{bubbles:true}));
  }, value);
  await selectPeriod("近 30 天");
  await visibleText("当前范围内暂无符合统计条件的成交。");
  await selectPeriod("全部时间");
  await visibleText("已核实 (1)");
  await click("已核实 (1)");
  assert.equal(await run(()=>[...document.querySelectorAll("[data-ledger-row]")].filter(el=>el.getClientRects().length).length),1);
  assert.deepEqual(await run(()=>[...document.querySelector(".sales-table tr[data-ledger-row]").cells]
    .slice(1,6).map(el=>el.innerText)),["1","¥20.00","¥20.00","¥17.00","5.88 折"]);
  await click("核对成交");
  await visibleText("记录成交 · Release Smoke Legacy CNY");
  assert.equal(await run(()=>document.querySelector('.sales-review input[name="qty"]').readOnly),true);
  await click("取消");
  await click("持仓与监控");

  await mkdir(blockedStage);
  const replacement = [{ ...rows.find(row => row.id === "old-cny"), id: "replacement", name: "Release Smoke Restored Ledger" }];
  await click("更多");
  await click("数据备份");
  await visibleText("备份台账 (.json)");
  await run(records => {
    const input = document.querySelector('input[accept=".json"]');
    const data = new DataTransfer();
    data.items.add(new File([JSON.stringify(records)], "release-backup.json", { type: "application/json" }));
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, replacement);
  await visibleText("确认替换");
  await click("确认替换");
  await visibleText("台账未替换");
  assert.equal(await bodyHas("已导入台账"), false);
  assert.equal(await run(()=>!!document.querySelector('[data-ledger-row="replacement"]')),false);
  assert.equal(await run(()=>!!document.querySelector('[data-ledger-row="old-cny"]')),true);
  assert.equal(await readFile(statePath, "utf8"), afterSale);
  await rmdir(blockedStage);
  await click("确认替换");
  await visibleText("已导入台账");
  await click("关闭");
  await visibleText("Release Smoke Restored Ledger");
  const restored = JSON.parse(await readFile(statePath, "utf8")).ledger;
  assert.deepEqual(restored.map(row => row.id).sort(), ["kept-usd", "replacement"]);
  assert.equal(restored.find(row => row.id === "kept-usd").currency, "USD");
  assert.equal(await readFile(statePath + ".bak", "utf8"), afterSale);
  console.log("Sale and restore reject failed writes, keep input, and commit once after retry.");

  // Stub only market IPC at the WebView boundary. Storage, native rendering,
  // navigation, refresh, sorting and alert handling still run in the package.
  await run(() => {
    const fetchReal = window.fetch.bind(window);
    const name = "Release Smoke Legacy CNY";
    window.releaseQuoteMode = "fresh";
    window.releaseCsqaqEnabled = true;
    window.releaseForeignBook = false;
    window.releaseMarketCalls = [];
    window.releaseSettingsLinks = [];
    window.releaseSteamLoginRequests = 0;
    window.releaseSaveCount = 0;
    window.releaseNotifications = [];
    window.fetch = async (input, init) => {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, location.href);
      if (url.hostname === "ipc.localhost") {
        const ok = value => new Response(JSON.stringify(value), {
          headers:{"Content-Type":"application/json","Tauri-Response":"ok"},
        });
        if (url.pathname === "/cmd_open_steam_login_window") {
          window.releaseSteamLoginRequests++;
          return ok(null);
        }
        if (url.pathname === "/cmd_open_csqaq_page") {
          window.releaseSettingsLinks.push(JSON.parse(init.body));
          return ok(null);
        }
        if (url.pathname === "/csqaq_set_token") {
          const {token,remember} = JSON.parse(init.body);
          if (token !== null && token !== "synthetic-local-token") throw new Error("Expected a synthetic credential");
          window.releaseCsqaqEnabled = !!token;
          return ok({enabled:!!token,remembered:!!token&&remember,can_remember:true,storage_error:null});
        }
        if (url.pathname === "/cmd_send_desktop_notification") {
          window.releaseNotifications.push(JSON.parse(init.body));
          return ok(null);
        }
        if (url.pathname === "/cmd_steam_history_status")
          return ok({webview_logged_in:false,cef_logged_in:false,active_source:null});
        if (url.pathname === "/cmd_fetch_steam_official_history")
          return ok({currency_prefix:"$",currency_suffix:"",source:"steam_webview",days:180,
            price_points:Array.from({length:180},(_,i)=>({at:Date.now()-(180-i)*86400000,value:999})),volume_points:[]});
      }
      if (url.hostname === "ipc.localhost" && url.pathname === "/steam_my_cs2_inventory") {
        const items = [
          {id:"1",name:"Test Protected",zh_name:"保护测试",quantity:1,marketable:false,trade_protected:true},
          {id:"2",name:"Test Free",zh_name:"可售测试",quantity:2,marketable:true,trade_protected:false},
        ];
        return new Response(JSON.stringify({items,next:null,total:2,skipped:0}), {
          headers:{"Content-Type":"application/json","Tauri-Response":"ok"},
        });
      }
      const allowed = ["csqaq_status", "csqaq_credential_status", "csqaq_quotes", "csqaq_watch_book", "csqaq_bid",
        "csqaq_chart", "csqaq_ranking", "fetch_steam_market_price", "fetch_steam_order_book"];
      const command = url.pathname.slice(1);
      if (url.hostname === "ipc.localhost" && command === "save_app_state") window.releaseSaveCount++;
      if (url.hostname !== "ipc.localhost" || !allowed.includes(command)) return fetchReal(input, init);
      window.releaseMarketCalls.push(command);
      let data;
      if (command === "csqaq_status") data = window.releaseCsqaqEnabled;
      if (command === "csqaq_credential_status") data = {enabled:true,remembered:true,can_remember:true,storage_error:null};
      if (command === "csqaq_quotes") data = { [name]: {id:7} };
      if (command === "csqaq_ranking") {
        const at=new Date().toISOString();
        if (window.releaseImageReady) {
          data = {rows:[{
            id:12195,name:"AUG | Tom Cat (Field-Tested)",label:"AUG | 汤姆猫 (久经沙场)",buff_id:null,yy_id:null,source_at:null,
            buy_quotes:{id:12195,fetched_at:at,buff_price:2,buff_quantity:106,yy_price:null,yy_quantity:0,source_at:null},
            steam_listing:3.74,steam_bid:{price:3.71,quantity:25,fetched_at:at,source_at:null},volume:223,
            image_url:"https://market.fp.ps.netease.com/file/65f585e9d58ed9e4a1b0c59eNE8S8pO405",
          }],fetched_at:at};
        } else data = { rows:window.releaseRankingReady?["Revolution Case","Fracture Case"].map((name,i)=>({
          id:7+i,name,label:i?"裂空":"变革",buff_id:null,yy_id:null,source_at:null,
          buy_quotes:{id:7+i,fetched_at:at,buff_price:2.50,buff_quantity:5,yy_price:null,yy_quantity:0,source_at:null},
          steam_listing:5.12,steam_bid:{price:4.60,quantity:32,fetched_at:at,source_at:null},volume:45,
        })):[], fetched_at:at };
      }
      if (command === "csqaq_chart") {
        const {name,platform,metric,days} = JSON.parse(init.body);
        const now=Date.now(), day=86400000;
        const today = Math.floor((now+8*3600000)/day);
        const forecastPoints = name==="Revolution Case" ? Array.from({length:180},(_,i)=>({
          at:(today+i-180)*day,
          value:metric==="turnover_number"?100+i%7:metric==="sell_price"?5.12:4.60,quantity:null,
        })) : [];
        const riskPoints = window.releaseRiskReady&&days===180&&name==="Revolution Case"&&metric==="sell_price" ?
          Array.from({length:30},(_,i)=>({at:(today+i-30)*day,value:100-2*i,quantity:null})) : null;
        data = { name, platform, metric, days, points: riskPoints ?? (days===180 ? forecastPoints : [
          {at:now-day*5,value:metric==="turnover_number"?260:7+platform,quantity:null},
          {at:now-day*4,value:null,quantity:null},
          {at:now-day*3,value:metric==="turnover_number"?441:9+platform,quantity:20},
          {at:now-day*2,value:metric==="turnover_number"?917:12+platform,quantity:25},
          {at:now-day,value:metric==="turnover_number"?1160:16+platform,quantity:29},
        ]) };
      }
      if (command === "csqaq_watch_book") {
        const payload = JSON.parse(init.body);
        if (["Revolution Case","Fracture Case"].includes(payload.name)) {
          const at=new Date().toISOString(), source=payload.name==="Revolution Case"?at:new Date(Date.now()-16*60000).toISOString();
          return new Response(JSON.stringify({name:payload.name,source_at:source,quotes:{id:7,buff_price:2.50,buff_quantity:5,
            yy_price:null,yy_quantity:0,fetched_at:at,source_at:source},steam_listing:5.12,steam_volume:45,bid:{
              price:4.60,quantity:32,fetched_at:at,source_at:source,
            }}),{headers:{"Content-Type":"application/json","Tauri-Response":"ok"}});
        }
        if (payload.name !== name) throw new Error("Wrong fixture item passed to CSQAQ detail");
        const fetched = new Date().toISOString();
        const source = window.releaseQuoteMode === "stale" ? new Date(Date.now()-16*60000).toISOString() : fetched;
        data = { name, source_at:source, quotes:{id:7,fetched_at:fetched,buff_price:65,buff_quantity:2,yy_price:null,yy_quantity:0},
          steam_listing:115, steam_volume:31, bid:{price:100, quantity:51, fetched_at:fetched, source_at:source} };
      }
      if (command === "fetch_steam_order_book") {
        const {appid, marketHashName} = JSON.parse(init.body);
        if (appid !== 730 || ![name, "Release Smoke Manual Case", "Fever Case"].includes(marketHashName))
          throw new Error("Wrong Steam order book");
        const at = new Date().toISOString();
        data = marketHashName === name || window.releaseForeignBook
          ? {currency:29,bid_cents:933,ask_cents:937,quantity:3,buy_total:85,sell_total:47,fetched_at:at}
          : {currency:23,bid_cents:11000,ask_cents:11500,quantity:4,buy_total:85,sell_total:47,fetched_at:at};
      }
      if (command === "csqaq_bid") {
        const payload = JSON.parse(init.body);
        if (!["Release Smoke Manual Case","Fever Case"].includes(payload.name) || !window.releaseCsqaqEnabled)
          throw new Error("Unexpected CSQAQ bid lookup");
        if (window.releaseQuoteMode === "unauthorized")
          return new Response(JSON.stringify("CSQAQ 未授权，请检查令牌与本机 IP 白名单"), {
            headers:{"Content-Type":"application/json","Tauri-Response":"error"},
          });
        const at = new Date().toISOString();
        data = {price:105,quantity:37,fetched_at:at,
          source_at:window.releaseQuoteMode === "stale" ? new Date(Date.now()-16*60000).toISOString() : at};
      }
      if (command === "fetch_steam_market_price") {
        const payload = JSON.parse(init.body);
        if (payload.marketHashName === "Revolution Case") {
          const at=new Date().toISOString();
          return new Response(JSON.stringify({appid:730,market_hash_name:payload.marketHashName,currency:23,lowest_price:5.12,
            median_price:5.06,median_price_raw:"¥5.06",lowest_price_raw:"¥5.12",volume:45,fetched_at:at,from_cache:false}),
            {headers:{"Content-Type":"application/json","Tauri-Response":"ok"}});
        }
        if (payload.marketHashName === "Release Smoke Manual Case") {
          if (payload.withBook) throw new Error("Duplicate Steam order book lookup");
          const fixture={appid:730,market_hash_name:payload.marketHashName,currency:23,lowest_price:115,volume:28,
            fetched_at:new Date().toISOString(),from_cache:false,lowest_price_raw:null,median_price:null,median_price_raw:null};
          return new Response(JSON.stringify(fixture), {
            headers:{"Content-Type":"application/json","Tauri-Response":"ok"},
          });
        }
        return new Response('"Unexpected direct Steam call for a CSQAQ tracked item"', {
          headers:{"Content-Type":"application/json", "Tauri-Response":"error"},
        });
      }
      return new Response(JSON.stringify(data), {headers:{"Content-Type":"application/json", "Tauri-Response":"ok"}});
    };
  });
  await click("持仓与监控");
  await click("返回监控");
  await visibleText("最近解冻");
  await click("设置");
  await visibleText("界面语言");
  await click("English");
  await visibleText("Sales & Review");
  await click("简体中文");
  await visibleText("界面语言");
  assert.deepEqual(await run(()=>[...document.querySelectorAll('dialog[open] nav button')].map(b=>b.innerText)),
    ["通用","行情来源","监控与通知","数据备份"]);
  await click("行情来源");
  await visibleText("登录 / 切换 Steam");
  await visibleText("验证 CNY 求购");
  await click("登录 / 切换 Steam");
  await waitFor("Steam sign-in requested once",()=>run(()=>window.releaseSteamLoginRequests===1));
  assert.equal(await run(()=>document.querySelector("dialog[open] #csqaq-token").value),"");
  await visibleText("CSQAQ 只读报价");
  const enterToken = () => run(() => {
    const input = document.querySelector("dialog[open] #csqaq-token");
    if (input.type !== "password" || input.value) throw new Error("Token field must start empty and masked");
    input.value = "synthetic-local-token";
  });
  await enterToken();
  await run(() => document.querySelectorAll("dialog[open] a").forEach(link=>link.click()));
  await waitFor("Two external links", () => run(()=>window.releaseSettingsLinks.length===2));
  assert.deepEqual(await run(()=>window.releaseSettingsLinks),[
    {url:"https://csqaq.com/"},{url:"https://docs.csqaq.com/doc-4588854"},
  ]);
  await click("保存并启用");
  await visibleText("仅本次启用");
  await enterToken();
  await run(() => document.querySelector('dialog[open] input[type="checkbox"]').click());
  await click("更新令牌");
  await visibleText("已记住令牌");
  await click("清除令牌");
  await visibleText("已清除令牌。");
  await click("关闭");
  const openMonitoring = () => run(()=>document.querySelector('.watch-view button[aria-label="监控与通知"]').click());
  const intervalValue = () => run(()=>[...document.querySelectorAll('select[aria-label="刷新周期"]')].map(s=>s.value));
  const setIntervalMinutes = (value) => run(minutes=>{
    const root = document.querySelector("dialog[open]") ?? document.querySelector(".watch-view");
    const select=root.querySelector('select[aria-label="刷新周期"]');
    if (select.disabled) throw new Error("Interval selection disabled");
    select.value=String(minutes);
    select.dispatchEvent(new Event("change",{bubbles:true}));
  }, value);
  assert.equal(await run(()=>/验证 CNY 求购|登录 \/ 切换 Steam|监控设置|通知设置/.test(document.querySelector(".watch-view").innerText)),false);
  assert.deepEqual(await intervalValue(),["10"]);
  await setIntervalMinutes(15);
  await openMonitoring();
  await visibleText("达标与到价提醒");
  assert.deepEqual(await intervalValue(),["15","15"]);
  await setIntervalMinutes(30);
  assert.deepEqual(await intervalValue(),["30","30"]);
  await click("行情来源");
  await visibleText("未配置");
  await enterToken();
  await click("保存并启用");
  await visibleText("已记住令牌");
  assert.equal(await run(()=>document.querySelector("dialog[open] #csqaq-token").value), "");
  assert.equal(await run(()=>JSON.stringify(localStorage).includes("synthetic-local-token")),false);
  assert.equal((await readFile(statePath,"utf8")).includes("synthetic-local-token"),false);
  await click("关闭");
  console.log("One settings dialog opens from the sidebar, market and monitor. Synthetic token save, update, clear and both official links pass.");
  await openMonitoring();
  await run(() => [...document.querySelectorAll("label")].find(l=>l.innerText.trim()==="桌面通知").querySelector("input").click());
  await visibleText("已开启 Windows 桌面通知");
  assert.equal(await run(()=>window.releaseNotifications.length), 1);
  await click("关闭");
  assert.deepEqual(await intervalValue(),["30"]);
  await click("添加");
  await click("从台账添加持仓");
  const chooseTrack = async platform => {
    await click("更多 ▾");
    await click("跟踪" + (platform === "BUFF" ? " BUFF" : platform));
  };
  await chooseTrack("BUFF");
  await click("自动监控");
  await visibleText("6.50 折");
  await visibleText("总价 ¥230.00");
  await visibleText("总价 ¥200.00");
  await visibleText("总到账 ¥200.00");
  await visibleText("总到账 ¥173.94");
  await visibleText("7.47 折");
  await visibleText("1 种达标");
  await visibleText("可售预计到账");
  await click("登记出售");
  await visibleText("请核对实际成交");
  assert.deepEqual(await run(()=>["qty","price","net"].map(k=>document.querySelector('dialog[open] input[name="'+k+'"]').value)),["2","115","100"]);
  await click("取消");
  assert.equal(await run(()=>document.querySelector("dialog[open]")),null);
  const displayedQuotes = () => run(() => {
    const row = document.querySelector(".watch-row");
    return [row.cells[3].innerText.split("\n")[0],row.cells[4].querySelector("div > span:last-child")?.innerText];
  });
  assert.deepEqual(await displayedQuotes(),["¥115.00","¥100.00"]);
  await click("最高求购");
  await visibleText("6.50 折");
  await visibleText("7.47 折");
  await visibleText("总到账 ¥173.94");
  assert.deepEqual(await displayedQuotes(),["¥115.00","¥100.00"]);
  await click("Steam 挂牌");
  await visibleText("总到账 ¥200.00");
  await visibleText("刷新结束");
  const calls = await run(() => window.releaseMarketCalls);
  assert.deepEqual(calls, ["csqaq_status","csqaq_quotes","csqaq_watch_book","fetch_steam_order_book"]);
  const alerts = await run(() => document.querySelector('main [role="status"]').textContent);
  assert(alerts.includes("· Steam 挂牌 ·"));
  assert(alerts.includes("· Steam 最高求购 ·"));
  const messages = await run(()=>window.releaseNotifications);
  assert.equal(messages.length, 2);
  assert(messages[1].body.includes("Steam 挂牌") && messages[1].body.includes("Steam 最高求购"));
  await waitFor("Persisted tracked BUFF price and highest bid", async () => {
    const watch = JSON.parse(await readFile(statePath, "utf8")).watchlist[0];
    return watch?.cost === 65 && watch?.watch_bid?.price === 100 && watch.history.at(-1)?.provider === "CSQAQ";
  });

  const nextQuerySeconds = () => run(()=>{
    const title = document.querySelector('.watch-view [role="switch"]').title;
    const time = title.match(/(\d+):(\d+):(\d+)/);
    if (!time) throw new Error("Missing next refresh time: "+title);
    return Number(time[1])*3600 + Number(time[2])*60 + Number(time[3]);
  });
  const longIntervalTime = await nextQuerySeconds();
  await openMonitoring();
  await setIntervalMinutes(10);
  await click("关闭");
  assert.equal((longIntervalTime - await nextQuerySeconds()+86400)%86400, 20*60);
  assert.deepEqual(await intervalValue(),["10"]);
  await click("自动监控");
  assert.equal(await run(()=>document.querySelector('.watch-view [role="switch"]').getAttribute("aria-checked")),"false");
  console.log("The gear opens monitoring, both interval selectors stay in sync and active monitoring is rescheduled.");

  await chooseTrack("悠悠有品");
  await click("刷新全部 (1)");
  await visibleText("悠悠有品 暂无有效在售报价");
  await visibleText("1 种刷新失败");
  assert.equal(await bodyHas("0 种达标"),false);

  await chooseTrack("BUFF");
  await run(() => { window.releaseQuoteMode = "stale"; });
  await click("刷新全部 (1)");
  await visibleText("CSQAQ 数据已过期或时间异常");
  assert.equal(await bodyHas("总价 ¥230.00"),false);
  await visibleText("1 种刷新失败");
  assert.equal(await bodyHas("0 种达标"),false);
  assert.equal(await run(() => document.querySelector('main [role="status"]').textContent), alerts);
  console.log("CSQAQ watchlist uses the selected platform, separates two alerts, and rejects missing or stale data.");

  await click("添加");
  await click("添加 / 批量改价");
  await run(() => {
    const input=document.querySelector("#watch-input");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input,"Release Smoke Manual Case 99");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await click("保存自选");
  await waitFor("Two watch rows saved", async()=>JSON.parse(await readFile(statePath,"utf8")).watchlist.length===2);
  await run(() => {window.releaseSaveCount=0;});
  await click("刷新全部 (2)");
  await waitFor("Both refreshed results written", async () => {
    const list=JSON.parse(await readFile(statePath,"utf8")).watchlist;
    return list.find(w=>w.name==="Release Smoke Manual Case")?.history.length===1;
  });
  assert.equal(await run(()=>window.releaseSaveCount),1);
  await click("仅关注");
  await visibleText("Release Smoke Manual Case");
  await click("详情");
  await visibleText("价差 CNY 5.00");
  await visibleText("求购总量 85");
  await click("Steam 官方");
  await visibleText("加载 Steam 官方历史");
  assert.equal(await bodyHas("在售消化"),false);
  await click("本地采样");
  await click("收起");
  await click("更多 ▾");
  await visibleText("改价 / 目标价");
  assert.equal(await run(() => document.querySelector(".watch-view").textContent.includes("模拟")),false);
  await click("改价 / 目标价");
  await visibleText("保存价格");
  await click("取消");
  assert.deepEqual(await displayedQuotes(),["¥115.00","¥110.00"]);
  console.log("Watchlist keeps quotes, spread and price editing with no simulation controls. Two refreshed rows require one state write.");

  const manualQuote = async () => JSON.parse(await readFile(statePath,"utf8")).watchlist.find(w=>w.name==="Release Smoke Manual Case");
  const refreshManual = async (foreign, enabled, mode="fresh") => {
    const previous = (await manualQuote()).history.length;
    await run(({foreign,enabled,mode})=>{
      window.releaseForeignBook = foreign;
      window.releaseCsqaqEnabled = enabled;
      window.releaseQuoteMode = mode;
      window.releaseMarketCalls = [];
      document.querySelector('.watch-row button[title="刷新"]').click();
    },{foreign,enabled,mode});
    await waitFor("Manual quote saved", async () => (await manualQuote()).history.length === previous + 1);
    return run(()=>window.releaseMarketCalls);
  };
  const directCalls = ["fetch_steam_market_price","fetch_steam_order_book"];
  const fallbackCalls = [...directCalls,"csqaq_status","csqaq_bid"];
  assert.deepEqual(await refreshManual(true,true),fallbackCalls);
  assert.deepEqual(await displayedQuotes(),["¥115.00","¥105.00"]);
  const fallback = await manualQuote();
  assert.deepEqual([fallback.cost, fallback.cost_source, fallback.watch_bid?.price, fallback.steam_book?.currency],[99,"手填",105,29]);
  assert(await run(()=>document.querySelector(".watch-row").cells[4].innerText.includes("CSQAQ")));
  await click("详情");
  await visibleText("CSQAQ · 最高求购 ¥105.00");
  assert.equal(await bodyHas("价差 HKD"),false);
  await click("收起");
  assert.equal(await run(()=>document.querySelector(".watch-row").cells[4].innerText.split("\n")[0]),"¥105.00");
  assert.equal(await bodyHas("登录 / 切换 Steam"),false);
  await click("设置");
  await click("行情来源");
  await visibleText("最近直查 · 匿名 · HKD");
  await click("验证 CNY 求购");
  await visibleText("CSQAQ 最高求购 ¥105.00");
  assert.equal(await run(()=>document.querySelector("dialog[open] form button:not([type])").disabled),false);
  await click("关闭");
  assert.equal(await bodyHas("最近直查"),false);
  assert.equal(await bodyHas("CSQAQ 最高求购 ¥105.00"),false);
  assert.deepEqual(await refreshManual(true,false),[...directCalls,"csqaq_status"]);
  await visibleText("暂无人民币求购");
  await run(()=>document.querySelector(".watch-row").cells[4].querySelector("button").click());
  await visibleText("CSQAQ 只读报价");
  await click("关闭");
  assert.equal((await manualQuote()).watch_bid,undefined);
  assert.deepEqual(await refreshManual(true,true,"stale"),fallbackCalls);
  await visibleText("CSQAQ 暂无报价");
  assert.equal((await manualQuote()).watch_bid,undefined);
  assert.deepEqual(await refreshManual(true,true,"unauthorized"),fallbackCalls);
  await click("未授权 · 去设置");
  await visibleText("CSQAQ 只读报价");
  await click("关闭");
  assert.equal(await run(()=>document.querySelectorAll(".watch-row").length),1);
  assert.deepEqual(await refreshManual(false,true),directCalls);
  assert.deepEqual(await displayedQuotes(),["¥115.00","¥110.00"]);
  assert.equal(await run(()=>document.querySelector(".watch-row").cells[4].innerText.includes("CSQAQ")),false);
  console.log("Watch bids use Steam CNY first and fall back to fresh CSQAQ bids only when enabled, preserving manual costs.");

  await click("添加");
  await click("从我的库存导入自选");
  await visibleText("确认导入 (1)");
  await run(() => {
    const input = document.querySelector('input[placeholder="搜索库存饰品名…"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"可售测试");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await visibleText("含搜索结果外的 1 种");
  await click("全选未添加");
  await visibleText("确认导入 (2)");
  await click("确认导入 (2)");
  await waitFor("Inventory watch rows saved", async () => {
    const rows=JSON.parse(await readFile(statePath,"utf8")).watchlist;
    return rows.length===4 && rows.some(row=>row.zh_name==="保护测试" && row.cost_source==="Steam 盯盘");
  });
  console.log("Protected preselection, Chinese filtering and multi-search import passed.");

  await click("设置");
  await waitFor("Currency ready", () => run(() => ![...document.querySelectorAll("dialog[open] button")]
    .find(b => b.textContent==="USD")?.disabled));
  await click("USD");
  await waitFor("USD saved", async () => JSON.parse(await readFile(statePath,"utf8")).currency==="USD");
  await click("行情来源");
  await visibleText("验证 USD 求购");
  assert.equal(await bodyHas("最近直查 · 匿名 · HKD"), false);
  await click("通用");
  await waitFor("CNY toggle ready", () => run(() => ![...document.querySelectorAll("dialog[open] button")]
    .find(b => b.textContent==="CNY")?.disabled));
  await click("CNY");
  await click("关闭");
  await click("挂刀排行");
  await waitFor("Local collection ready", () => run(() => [...document.querySelectorAll("button")]
    .some(b => b.textContent==="常用与手录" && !b.disabled && b.getClientRects().length)));
  await click("CSQAQ 设置");
  await visibleText("已记住令牌");
  assert.equal(await run(() => [...document.querySelectorAll("label")].find(l=>l.textContent.includes("在此电脑记住令牌"))
    .querySelector("input").checked),true);
  await click("关闭");
  await click("常用与手录");
  await click("变革");
  await visibleText("多平台");
  // Switching detail records must replace both stateful widgets, not leave old
  // forecast cards behind. In v0.15.7 these siblings shared a React key.
  for (const [label, name] of [["裂空","Fracture Case"],["千瓦","Kilowatt Case"],["变革","Revolution Case"]]) {
    await click(label);
    await waitFor("Selected item " + name, () => run(value =>
      document.querySelector("#market-detail > header")?.innerText.includes(value), name));
    assert.deepEqual(await run(() => ["第 7 天数据预测","本地报价采样"].map(
      label => document.querySelectorAll('#market-detail section[aria-label="' + label + '"]').length)),
      [1,1], "One forecast card and one local chart after selecting " + name);
  }
  console.log("Switching items keeps exactly one estimate card and one local chart.");

  await click("多平台");
  await waitFor("Three distinct historical series", () => run(() => document.querySelectorAll("[data-history-series]").length===3));
  assert.equal(await run(() => document.querySelector("[data-history-series='1'] path").getAttribute("d").split("M").length-1),2);
  await run(() => {
    const svg=document.querySelector('svg[aria-label="CSQAQ 单品历史图"]');
    const box=svg.getBoundingClientRect();
    svg.setPointerCapture=()=>{};
    for (const [type,offset] of [["pointerdown",.21],["pointermove",.87],["pointerup",.87]])
      svg.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:1,pointerType:"mouse",button:0,
        clientX:box.left+offset*box.width,clientY:box.top+box.height/2}));
  });
  await visibleText("重置缩放");
  await click("重置缩放");
  const readCursor = () => run(() => document.querySelector('[aria-label="当前光标数据"]').textContent);
  const latest = await readCursor();
  await run(() => document.querySelector('svg[aria-label="CSQAQ 单品历史图"]')
    .dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true})));
  await waitFor("Keyboard moves the historical cursor",async()=>await readCursor()!==latest);
  await click("Steam 日成交");
  await waitFor("Steam volume is shown as bars", () => run(() =>
    document.querySelectorAll("[data-history-series='3'] rect").length>1));
  await run(() => document.querySelector('[aria-label="历史时间范围"] button').click());
  await waitFor("Shorter period reaches the data source", () => run(() =>
    window.releaseMarketCalls.filter(c=>c==="csqaq_chart").length >= 5));
  await click("关闭图表");
  assert.equal(await run(() => !!document.querySelector('[aria-label="CSQAQ 单品历史图"]')),false);
  console.log("Historical price and volume, gaps, keyboard readout, period changes, and on-demand chunks pass.");

  await visibleText("生成第 7 天预测");
  await run(() => {
    const input=document.querySelector('input[aria-label="BUFF 人民币报价"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"2.50");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await run(() => [...document.querySelectorAll("#market-detail summary")].find(x=>x.textContent==="手录 BUFF 价格").click());
  await click("保存 BUFF");
  await visibleText("BUFF 报价已保存");
  await click("生成第 7 天预测");
  await visibleText("重新计算预测");
  const forecastCards = await run(() => ["Steam 挂牌预测","Steam 最高求购预测"].map(x=>
    document.querySelector('[aria-label="'+x+'"]').innerText));
  assert(forecastCards[0].includes("5.12") && forecastCards[0].includes("5.61 折"));
  assert(forecastCards[1].includes("4.60") && forecastCards[1].includes("6.25 折"));
  assert(forecastCards.every(s=>s.includes("参考区间") && !s.includes("留出回测")));
  assert.equal(await run(()=>document.querySelectorAll('#market-detail [aria-label="第 7 天数据预测"] details:not([open])').length),3);
  assert.equal(await bodyHas("手动情景试算"),false);

  await click("裂空");
  await waitFor("Different item is selected", () => run(() => document.querySelector("#market-detail > header")?.innerText.includes("Fracture Case")));
  await click("生成第 7 天预测");
  await visibleText("重新计算预测");
  await visibleText("官方历史币种不符或未知");
  assert.equal(await run(() => [...document.querySelectorAll('[aria-label="第 7 天数据预测"] h5')]
    .filter(el=>el.parentElement.innerText.includes("数据不足")).length),2);
  assert.equal(await run(() => document.querySelector('[aria-label="第 7 天数据预测"]').innerText.includes("预测价")),false);
  console.log("Day-7 forecasts and discounts pass for both Steam routes; insufficient history does not get a numerical forecast.");

  await run(() => {window.releaseRankingReady=true; window.releaseRiskReady=true;});
  await click("CSQAQ 挂刀排行");
  await click("刷新排行");
  await visibleText("源时间未知 · 待核验");
  const ranking = () => run(() => [...document.querySelectorAll('table[aria-label="挂刀排行结果"] tbody tr')].map(row=>({
    item:row.querySelector("td").textContent, text:row.innerText,
    canTrial:[...row.querySelectorAll("button")].some(b=>b.textContent==="试算"&&!b.disabled),
  })));
  assert.equal((await ranking()).filter(row=>row.canTrial).length,0);
  assert.equal(await run(() => document.querySelector("#market-advanced").hidden),true);
  await click("更多筛选");
  assert.equal(await run(() => document.querySelector("#market-advanced").hidden),false);
  await click("收起筛选");
  await click("手填试算");
  await visibleText("已带入饰品。");
  assert.deepEqual(await run(() => ["买入单价","预计寄售价"]
    .map(label=>document.querySelector('input[aria-label="'+label+'"]').value)),["",""]);
  assert((await run(() => document.querySelector('[aria-label="行情试算来源"]').innerText)).includes("Revolution Case"));
  assert.deepEqual(JSON.parse(await readFile(statePath,"utf8")).ledger,restored);
  await click("返回行情");

  await run(() => {
    const input=document.querySelector('input[aria-label="搜索武器箱"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Fracture");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await click("核验前 1 件");
  await visibleText("0 件源时间有效");
  assert.equal((await ranking()).length,1);
  assert((await ranking())[0].text.includes("已过期"));
  await click("清空筛选");
  // Next batch advances past the already attempted stale row.
  await click("核验前 1 件");
  await visibleText("1 件源时间有效");
  const verifiedRows=await ranking();
  assert.equal(verifiedRows.filter(row=>row.canTrial).length,1);
  assert(verifiedRows[0].item.includes("变革"));
  assert(verifiedRows[1].text.includes("已过期"));
  await click("变革");
  await visibleText("查 Steam 近期成交");
  assert.equal(await run(() => [...document.querySelectorAll('#market-detail button')].filter(x=>
    /(刷新此饰品|核验买卖报价)/.test(x.textContent)).length),1);
  await click("查 Steam 近期成交");
  await visibleText("5.06");
  assert((await run(() => document.querySelector('[aria-label="近期成交中位价参考"]').innerText)).includes("5.06"));
  assert(!verifiedRows[0].text.includes("5.06"));
  await visibleText("生成第 7 天预测");
  const previousQueries = await run(()=>window.releaseMarketCalls.filter(c=>c==="csqaq_chart").length);
  await click("生成第 7 天预测");
  await visibleText("近七天下跌");
  await visibleText("近月回撤较大");
  assert.equal(await run(()=>window.releaseMarketCalls.filter(c=>c==="csqaq_chart").length),previousQueries+3);
  console.log("Ranking withholds unknown/stale sources; median quote and explained risk labels are separate.");
  await run(() => {window.releaseImageReady=true;});
  await click("刷新排行");
  await visibleText("AUG | 汤姆猫");
  const renderedImage = await run(() => {
    const row=document.querySelector('table[aria-label="挂刀排行结果"] tbody tr');
    return {src:row.querySelector("img")?.getAttribute("src"), volume:row.cells[4].innerText,
      unchecked:row.innerText.includes("待核验"), sections:[...document.querySelectorAll("nav p")].map(p=>p.textContent)};
  });
  assert(renderedImage.src?.startsWith("https://market.fp.ps.netease.com/file/"));
  assert.match(renderedImage.volume,/223\s+快照/);
  assert.equal(renderedImage.unchecked,true);
  assert.deepEqual(renderedImage.sections,["选品与试算","资产管理","工具"]);
  if(process.env.RELEASE_LIVE_IMAGE_CHECK==="1") {
    await run(() => document.querySelector('table[aria-label="挂刀排行结果"] tbody img').scrollIntoView());
    await waitFor("Actual NetEase thumbnail loads in the packaged app", () => run(() =>
      document.querySelector('table[aria-label="挂刀排行结果"] tbody img')?.naturalWidth>0));
  }
  console.log("New NetEase item image renders; daily volume remains visible before price verification.");

  await click("持仓与监控");
  await click("设置");
  await click("数据备份");
  const beforePreview = await readFile(statePath, "utf8");
  await run(() => [...document.querySelectorAll("summary")].find(s=>s.textContent==="自动备份与恢复").click());
  await waitFor("Daily backup available", () => run(() =>
    !!document.querySelector('select[aria-label="选择台账备份"] option[value$="-daily.json"]')));
  await run(() => {
    const select=document.querySelector('select[aria-label="选择台账备份"]');
    select.value=select.querySelector('option[value$="-daily.json"]').value;
    select.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await visibleText("确认替换");
  assert.equal(await readFile(statePath,"utf8"),beforePreview);
  await click("确认替换");
  await waitFor("Daily backup restored",async()=>{
    const ledger=JSON.parse(await readFile(statePath,"utf8")).ledger;
    return ledger.some(i=>i.id==="old-cny" && i.quantity===3) && !ledger.some(i=>i.id==="replacement");
  });
  const recovered=JSON.parse(await readFile(statePath,"utf8"));
  const previousState=JSON.parse(beforePreview);
  assert.deepEqual(recovered.ledger.filter(i=>i.currency==="USD"),previousState.ledger.filter(i=>i.currency==="USD"));
  assert.deepEqual(recovered.watchlist.map(i=>i.id),previousState.watchlist.map(i=>i.id));
  console.log("Daily archive preview is read-only and restore preserves USD records and watchlist IDs.");


} finally {
  ws?.close();
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill();
    await Promise.race([exited, delay(5000, undefined, { ref: false })]);
  }
  // temp is freshly allocated above, never supplied by a caller.
  await rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
