import express from "express";

const app = express();
const PORT = process.env.PORT || 3000;
const API_BASE = process.env.CANADA28_API_BASE || "https://www.pc28.work";
const API_KEY = process.env.CANADA28_API_KEY || "";
const KEY_HEADER = process.env.CANADA28_KEY_HEADER || "X-Api-Key";
const KEY_PREFIX = process.env.CANADA28_KEY_PREFIX || "";
const DATA_PATH = process.env.CANADA28_DATA_PATH || "/api/kj?format=json&nbr=1";
const HISTORY_PATH = process.env.CANADA28_HISTORY_PATH || "/api/kj?format=json&nbr=100";

app.use(express.static("public", { maxAge: "1h" }));
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, configured: Boolean(API_BASE && API_KEY), providerConfigured: Boolean(API_BASE) });
});

async function upstream(path) {
  if (!API_BASE || !API_KEY) {
    const err = new Error("服务端尚未配置开奖 API。请在部署平台设置 CANADA28_API_BASE 和 CANADA28_API_KEY。");
    err.status = 503; throw err;
  }
  const url = new URL(path, API_BASE.endsWith("/") ? API_BASE : API_BASE + "/");
  const headers = { Accept: "application/json" };
  headers[KEY_HEADER] = KEY_PREFIX + API_KEY;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const r = await fetch(url, { headers, signal: controller.signal, cache: "no-store" });
    const body = await r.text();
    if (!r.ok) {
      const err = new Error(`上游开奖服务返回 HTTP ${r.status}`);
      err.status = 502; throw err;
    }
    try { return JSON.parse(body); }
    catch { const err = new Error("上游返回的不是 JSON，请核对 API 地址或套餐权限"); err.status = 502; throw err; }
  } catch (e) {
    if (e.name === "AbortError") { const err = new Error("上游请求超时"); err.status = 504; throw err; }
    throw e;
  } finally { clearTimeout(timer); }
}
app.get("/api/latest", async (_req, res) => {
  try { res.set("Cache-Control", "no-store"); res.json({ ok: true, data: await upstream(DATA_PATH) }); }
  catch (e) { res.status(e.status || 502).json({ ok: false, error: e.message }); }
});
app.get("/api/history", async (req, res) => {
  try {
    const u = new URL(HISTORY_PATH, API_BASE.endsWith("/") ? API_BASE : API_BASE + "/");
    u.searchParams.set("nbr", String(Math.min(100, Math.max(1, Number(req.query.limit) || 100))));
    // Keep the API key exclusively on the server.
    if (!API_BASE || !API_KEY) throw Object.assign(new Error("服务端尚未配置开奖 API"), {status:503});
    const headers = { Accept: "application/json" }; headers[KEY_HEADER] = KEY_PREFIX + API_KEY;
    const r = await fetch(u, { headers, cache: "no-store" });
    if (!r.ok) throw Object.assign(new Error(`上游开奖服务返回 HTTP ${r.status}`), {status:502});
    res.set("Cache-Control", "no-store"); res.json({ok:true, data: await r.json()});
  } catch(e) { res.status(e.status || 502).json({ok:false,error:e.message}); }
});
app.listen(PORT, () => console.log(`Canada28 dashboard listening on ${PORT}`));
