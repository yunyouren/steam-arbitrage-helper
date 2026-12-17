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
    const button = [...document.querySelectorAll("button")].find(b => b.getClientRects().length && b.textContent.trim() === text);
    if (!button || button.disabled) throw new Error("No enabled button: " + text);
    button.click();
  }, label);
  await waitFor("Home rendered", () => run(v =>
    !!window.__TAURI_INTERNALS__ && !!document.querySelector("#root > div")
      && !!document.querySelector("main h2") && document.querySelector("aside").innerText.includes("v" + v), version
  ), 20000);

  const guest = await run(() => window.__TAURI_INTERNALS__.invoke("csqaq_credential_status"));
  assert.deepEqual(guest, {enabled:false,remembered:false,can_remember:false,storage_error:null},
    "The packaged isolated preview must not read real credentials");
  await run(() => [...document.querySelectorAll("details summary")].find(s=>s.textContent.startsWith("CSQAQ 只读报价")).click());
  await visibleText("在此电脑记住令牌");

  const entryScripts = await run(() => performance.getEntriesByType("resource").map(e=>e.name));
  assert(!entryScripts.some(url=>/\/(PluginsView|LedgerView|WatchView|MarketDetail|CsqaqHistory)-/.test(url)),
    "Heavy panels must not load before they are opened");

  await click("Steam 扩展管理");
  await visibleText("打开 Steam 扩展页");
  await click("7 天台账与复盘");
  await visibleText("Release Smoke Legacy CNY");
  await visibleText("发行商费率 10%");
  assert.equal(await bodyHas("Release Smoke Other Currency"), false);
  console.log("Packaged home, Steam extension management, and legacy ledger render.");

  const legacy = await readFile(statePath, "utf8");
  await click("记一笔挂刀");
  await run(() => [...document.querySelectorAll("summary")].find(s => s.textContent === "查看填表示例").click());
  await visibleText("以下价格和时间是演示值");
  await visibleText("Revolution Case · CS2");
  assert.deepEqual(await run(() => ["实际购入单价","预期 Steam 卖价","实际买入时间"].map(
    name => document.querySelector('input[aria-label="' + name + '"]').value
  )), ["", "", ""]);
  await click("记一笔挂刀");
  assert.equal(await readFile(statePath, "utf8"), legacy);
  console.log("Ledger example is view-only and never pre-fills the actual cost or purchase date.");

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
  assert.equal(await run(() => document.querySelector('input[name="qty"]') === null), true);
  const afterSale = await readFile(statePath, "utf8");
  const rows = JSON.parse(afterSale).ledger;
  assert.equal(rows.length, 3);
  assert.equal(rows.find(row => row.id === "old-cny").quantity, 2);
  const sold = rows.filter(row => row.status === "sold");
  assert.equal(sold.length, 1);
  assert.equal(sold[0].quantity, 1);
  assert.equal(sold[0].sold_net_received, 17);
  assert.equal(JSON.stringify(JSON.parse(await readFile(statePath + ".bak", "utf8"))), JSON.stringify(JSON.parse(legacy)));

  await mkdir(blockedStage);
  const replacement = [{ ...rows.find(row => row.id === "old-cny"), id: "replacement", name: "Release Smoke Restored Ledger" }];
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
  assert.equal(await bodyHas("Release Smoke Restored Ledger"), false);
  assert.equal(await readFile(statePath, "utf8"), afterSale);
  await rmdir(blockedStage);
  await click("确认替换");
  await visibleText("已导入台账");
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
    window.releaseMarketCalls = [];
    window.releaseSaveCount = 0;
    window.fetch = async (input, init) => {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, location.href);
      const allowed = ["csqaq_status", "csqaq_credential_status", "csqaq_quotes", "csqaq_watch_book", "csqaq_chart", "csqaq_ranking", "fetch_steam_market_price"];
      const command = url.pathname.slice(1);
      if (url.hostname === "ipc.localhost" && command === "save_app_state") window.releaseSaveCount++;
      if (url.hostname !== "ipc.localhost" || !allowed.includes(command)) return fetchReal(input, init);
      window.releaseMarketCalls.push(command);
      let data;
      if (command === "csqaq_status") data = true;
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
        const riskPoints = window.releaseRiskReady&&days===30&&name==="Revolution Case"&&metric==="sell_price" ?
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
      if (command === "fetch_steam_market_price") {
        const payload = JSON.parse(init.body);
        if (payload.marketHashName === "Revolution Case") {
          const at=new Date().toISOString();
          return new Response(JSON.stringify({appid:730,market_hash_name:payload.marketHashName,currency:23,lowest_price:5.12,
            median_price:5.06,median_price_raw:"¥5.06",lowest_price_raw:"¥5.12",volume:45,fetched_at:at,from_cache:false}),
            {headers:{"Content-Type":"application/json","Tauri-Response":"ok"}});
        }
        if (payload.marketHashName === "Release Smoke Manual Case") {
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
  await click("自选监控");
  await visibleText("从台账添加持仓");
  await click("从台账添加持仓");
  const chooseTrack = platform => run(value => {
    const select = document.querySelector('select[aria-label="Release Smoke Legacy CNY 跟踪平台"]');
    select.value = value;
    select.dispatchEvent(new Event("change", {bubbles:true}));
  }, platform);
  await chooseTrack("BUFF");
  await click("刷新全部 (1)");
  await visibleText("6.50 折");
  await visibleText("7.47 折");
  await visibleText("刷新结束");
  const calls = await run(() => window.releaseMarketCalls);
  assert.deepEqual(calls, ["csqaq_status","csqaq_quotes","csqaq_watch_book"]);
  const alerts = await run(() => document.querySelector('main [role="status"]').textContent);
  assert(alerts.includes("· Steam 挂牌 ·"));
  assert(alerts.includes("· Steam 最高求购 ·"));
  await waitFor("Persisted tracked BUFF price and highest bid", async () => {
    const watch = JSON.parse(await readFile(statePath, "utf8")).watchlist[0];
    return watch?.cost === 65 && watch?.watch_bid?.price === 100 && watch.history.at(-1)?.provider === "CSQAQ";
  });

  await chooseTrack("悠悠有品");
  await click("刷新全部 (1)");
  await visibleText("悠悠有品 暂无有效在售报价");
  await visibleText("0 件达标");

  await chooseTrack("BUFF");
  await run(() => { window.releaseQuoteMode = "stale"; });
  await click("刷新全部 (1)");
  await visibleText("CSQAQ 数据已过期或时间异常");
  await visibleText("0 件达标");
  assert.equal(await run(() => document.querySelector('main [role="status"]').textContent), alerts);
  console.log("CSQAQ watchlist uses the selected platform, separates two alerts, and rejects missing or stale data.");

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
  console.log("Two refreshed watch rows require one state write.");

  await waitFor("Currency ready", () => run(() => ![...document.querySelectorAll("aside button")]
    .find(b => b.textContent==="USD")?.disabled));
  await click("USD");
  await waitFor("USD saved", async () => JSON.parse(await readFile(statePath,"utf8")).currency==="USD");
  await waitFor("CNY toggle ready", () => run(() => ![...document.querySelectorAll("aside button")]
    .find(b => b.textContent==="CNY")?.disabled));
  await click("CNY");
  await click("挂刀排行");
  await waitFor("Local collection ready", () => run(() => [...document.querySelectorAll("button")]
    .some(b => b.textContent==="常用与手录" && !b.disabled && b.getClientRects().length)));
  await visibleText("CSQAQ 只读报价 · 已记住令牌");
  await run(() => [...document.querySelectorAll("details summary")].find(s=>s.textContent.startsWith("CSQAQ 只读报价")).click());
  assert.equal(await run(() => [...document.querySelectorAll("label")].find(l=>l.textContent.includes("在此电脑记住令牌"))
    .querySelector("input").checked),true);
  await click("常用与手录");
  await click("变革");
  await visibleText("打开单品历史图");
  // Switching detail records must replace both stateful widgets, not leave old
  // forecast cards behind. In v0.15.7 these siblings shared a React key.
  for (const [label, name] of [["裂空","Fracture Case"],["千瓦","Kilowatt Case"],["变革","Revolution Case"]]) {
    await click(label);
    await waitFor("Selected item " + name, () => run(value =>
      document.querySelector("#market-detail > header")?.innerText.includes(value), name));
    assert.deepEqual(await run(() => ["第 7 天估算","本地报价采样"].map(
      label => document.querySelectorAll('#market-detail section[aria-label="' + label + '"]').length)),
      [1,1], "One forecast card and one local chart after selecting " + name);
  }
  console.log("Switching items keeps exactly one estimate card and one local chart.");

  await click("打开单品历史图");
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
  assert(forecastCards.every(s=>s.includes("参考区间") && s.includes("留出回测")));
  assert.equal(await run(() => document.querySelector('section[aria-label="第 7 天估算"]').closest("details").open),false);

  await click("裂空");
  await waitFor("Different item is selected", () => run(() => document.querySelector("#market-detail > header")?.innerText.includes("Fracture Case")));
  await click("生成第 7 天预测");
  await visibleText("重新计算预测");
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
  await visibleText("分析近 30 天风险");
  await click("分析近 30 天风险");
  await visibleText("近七天下跌");
  await visibleText("近月回撤较大");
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
  assert.deepEqual(renderedImage.sections,["选品与试算","记录与复盘","工具"]);
  if(process.env.RELEASE_LIVE_IMAGE_CHECK==="1") {
    await run(() => document.querySelector('table[aria-label="挂刀排行结果"] tbody img').scrollIntoView());
    await waitFor("Actual NetEase thumbnail loads in the packaged app", () => run(() =>
      document.querySelector('table[aria-label="挂刀排行结果"] tbody img')?.naturalWidth>0));
  }
  console.log("New NetEase item image renders; daily volume remains visible before price verification.");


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
