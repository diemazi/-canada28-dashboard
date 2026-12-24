export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({ ok: true, configured: Boolean(env.CANADA28_API_BASE && env.CANADA28_API_KEY) });
    }

    if (url.pathname === "/api/latest" || url.pathname === "/api/history") {
      try {
        if (!env.CANADA28_API_BASE || !env.CANADA28_API_KEY) {
          return json({ ok: false, error: "服务端尚未配置开奖 API，请在 Cloudflare Worker 的 Settings > Variables and Secrets 中添加密钥。" }, 503);
        }

        const isHistory = url.pathname === "/api/history";
        const configuredPath = isHistory
          ? (env.CANADA28_HISTORY_PATH || "/api/kj?format=json&nbr=100")
          : (env.CANADA28_DATA_PATH || "/api/kj?format=json&nbr=1");

        const upstreamUrl = new URL(configuredPath, env.CANADA28_API_BASE.endsWith("/")
          ? env.CANADA28_API_BASE
          : env.CANADA28_API_BASE + "/");

        if (isHistory) {
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 100));
          upstreamUrl.searchParams.set("nbr", String(limit));
        }

        const headers = { "Accept": "application/json" };
        headers[env.CANADA28_KEY_HEADER || "X-Api-Key"] =
          (env.CANADA28_KEY_PREFIX || "") + env.CANADA28_API_KEY;

        const upstream = await fetch(upstreamUrl.toString(), {
          method: "GET",
          headers,
          cf: { cacheTtl: 0, cacheEverything: false }
        });

        const body = await upstream.text();
        if (!upstream.ok) {
          return json({ ok: false, error: `上游开奖服务返回 HTTP ${upstream.status}` }, 502);
        }

        let data;
        try { data = JSON.parse(body); }
        catch { return json({ ok: false, error: "上游返回的不是 JSON，请核对 API 地址、路径或权限。" }, 502); }

        return json({ ok: true, data });
      } catch (err) {
        return json({ ok: false, error: err?.message || "请求上游开奖服务失败" }, 502);
      }
    }

    // Static frontend assets
    return env.ASSETS.fetch(request);
  }
};

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}
