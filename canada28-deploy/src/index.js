export default {
  // Independent background sync: runs on Cloudflare Cron even when no browser is open.
  async scheduled(controller, env, ctx) {
    const startedAt = new Date().toISOString();
    const startedMs = Date.now();
    if (!env.DRAW_KV) {
      console.error("DRAW_KV binding missing; create and bind the KV namespace.");
      return;
    }
    let lastError = null;
    try {
      let rows = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await fetch("https://jnd28-kj.net/api/today-history?limit=1000&_cron=" + Date.now() + "_" + attempt, {
            headers: { "Accept": "application/json", "Cache-Control": "no-cache", "Pragma": "no-cache" },
            cache: "no-store",
            signal: AbortSignal.timeout(15000)
          });
          if (!response.ok) throw new Error("开奖源 HTTP " + response.status);
          rows = normalizeRows(await response.json());
          if (!rows.length) throw new Error("开奖源没有返回可识别的开奖记录");
          break;
        } catch (error) {
          lastError = error;
          if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1200 * (attempt + 1)));
        }
      }
      if (!rows.length) throw lastError || new Error("连续三次获取开奖数据失败");
      const previous = await env.DRAW_KV.get("latest-snapshot", "json");
      const latest = rows[0];
      if (previous?.latestIssue && Number(previous.latestIssue) > Number(latest.issue)) {
        throw new Error("上游返回期号 " + latest.issue + " 落后于 KV 已保存期号 " + previous.latestIssue + "，为防止旧数据覆盖已保留原快照");
      }
      const syncedAt = new Date().toISOString();
      const snapshot = { ok: true, syncedAt, latestIssue: latest.issue, rows: rows.slice(0, 1000) };
      await env.DRAW_KV.put("latest-snapshot", JSON.stringify(snapshot), { expirationTtl: 259200 });
      const status = {
        ok: true, startedAt, finishedAt: syncedAt, syncedAt,
        latestIssue: snapshot.latestIssue, rowCount: snapshot.rows.length,
        durationMs: Date.now() - startedMs, error: null
      };
      await env.DRAW_KV.put("sync-status", JSON.stringify(status), { expirationTtl: 604800 });
      console.log("Canada28 background sync OK:", snapshot.latestIssue, "rows:", rows.length, "durationMs:", status.durationMs);
    } catch (error) {
      const message = error?.message || String(error);
      const status = {
        ok: false, startedAt, finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs, error: message
      };
      try { await env.DRAW_KV.put("sync-status", JSON.stringify(status), { expirationTtl: 604800 }); } catch (kvError) {
        console.error("Could not save sync failure status:", kvError?.message || kvError);
      }
      console.error("Canada28 background sync failed:", message);
    }
  },
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      let snapshot = null, syncStatus = null;
      if (env.DRAW_KV) {
        try {
          [snapshot, syncStatus] = await Promise.all([
            env.DRAW_KV.get("latest-snapshot", "json"),
            env.DRAW_KV.get("sync-status", "json")
          ]);
        } catch (error) {
          return json({ ok: false, source: "jnd28-kj.net", kv: "unavailable", error: error?.message || String(error) }, 503);
        }
      }
      const parsedSyncTime = snapshot?.syncedAt ? Date.parse(snapshot.syncedAt) : NaN;
      const ageMs = Number.isFinite(parsedSyncTime) ? Math.max(0, Date.now() - parsedSyncTime) : null;
      const snapshotFresh = ageMs !== null && ageMs <= 120000;
      return json({
        ok: !!env.DRAW_KV && snapshotFresh,
        source: "jnd28-kj.net",
        kv: env.DRAW_KV ? "connected" : "missing",
        snapshot: snapshot ? {
          syncedAt: snapshot.syncedAt,
          ageSeconds: ageMs == null ? null : Math.floor(ageMs / 1000),
          stale: !snapshotFresh,
          latestIssue: snapshot.latestIssue,
          rowCount: Array.isArray(snapshot.rows) ? snapshot.rows.length : 0
        } : null,
        lastSync: syncStatus
      });
    }

    if (url.pathname === "/api/archive" || url.pathname === "/api/latest") {
      try {
        const today = new Date();
        const isLatest = url.pathname === "/api/latest";
        if (isLatest && env.DRAW_KV) {
          const saved = await env.DRAW_KV.get("latest-snapshot", "json");
          const snapshotAgeMs = saved?.syncedAt ? Date.now() - Date.parse(saved.syncedAt) : Infinity;
          if (saved && Array.isArray(saved.rows) && saved.rows.length && snapshotAgeMs >= 0 && snapshotAgeMs <= 120000) {
            return json({ ok: true, rows: saved.rows, source: "background-cron", syncedAt: saved.syncedAt, latestIssue: saved.latestIssue });
          }
        }
        const from = isLatest
          ? new Date(today.getTime() - 3 * 86400000).toISOString().slice(0, 10)
          : (url.searchParams.get("from") || "2025-01-01");
        const to = isLatest
          ? today.toISOString().slice(0, 10)
          : (url.searchParams.get("to") || today.toISOString().slice(0, 10));

        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
          return json({ ok: false, error: "日期格式错误" }, 400);
        }

        const start = new Date(from + "T00:00:00Z");
        const end = new Date(to + "T00:00:00Z");
        const days = Math.floor((end - start) / 86400000);
        if (days > 1100) {
          return json({ ok: false, error: "单次最多查询约三年历史" }, 400);
        }

        const chunks = [];
        let cursor = new Date(start);

        while (cursor <= end) {
          const monthEnd = new Date(Date.UTC(
            cursor.getUTCFullYear(),
            cursor.getUTCMonth() + 1,
            0
          ));
          const chunkEnd = monthEnd < end ? monthEnd : end;

          chunks.push({
            start: cursor.toISOString().slice(0, 10) + " 00:00:00",
            end: chunkEnd.toISOString().slice(0, 10) + " 23:59:59"
          });

          cursor = new Date(chunkEnd.getTime() + 86400000);
        }

        // 历史区间先按月请求；若返回接近上游常见分页上限的数量，
        // 自动二分日期时间范围继续取数，避免每月只拿到前 1,000 条。
        const cache = caches.default;
        const results = [];
        let upstreamRequestCount = 0;
        let splitRequestCount = 0;

        async function fetchRange(chunk, depth = 0) {
          const apiUrl = isLatest
            ? "https://jnd28-kj.net/api/today-history?limit=1000"
            : "https://jnd28-kj.net/api/search?start_date=" +
              encodeURIComponent(chunk.start) + "&end_date=" +
              encodeURIComponent(chunk.end);
          const requestUrl = isLatest
            ? apiUrl + "&_live=" + Date.now()
            : apiUrl;
          const cacheKey = new Request(apiUrl, { method: "GET" });
          let data = null;
          const cached = isLatest ? null : await cache.match(cacheKey);
          if (cached) {
            const cachedData = await cached.json();
            if (collectItems(cachedData).length > 0) data = cachedData;
            else await cache.delete(cacheKey);
          }
          if (data === null) {
            let response = null;
            let lastFetchError = null;
            for (let attempt = 0; attempt < 3; attempt++) {
              try {
                response = await fetch(requestUrl, {
                  headers: {
                    "Accept": "application/json",
                    "User-Agent": "Canada28Dashboard/1.0",
                    "Cache-Control": "no-cache",
                    "Pragma": "no-cache"
                  },
                  cache: "no-store",
                  signal: AbortSignal.timeout(12000)
                });
                if (response.status !== 429 && response.status < 500) break;
                lastFetchError = new Error("上游 HTTP " + response.status);
              } catch (fetchError) {
                lastFetchError = fetchError;
                response = null;
              }
              if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
            }
            if (!response) throw new Error("上游开奖接口连续超时或网络失败：" + (lastFetchError?.message || "未知错误"));
            if (!response.ok) throw new Error("开奖接口返回 HTTP " + response.status + "（已自动重试）");
            data = await response.json();
            if (data === null || (typeof data !== "object")) throw new Error("开奖接口返回格式不是有效 JSON 记录");
            if (!isLatest && collectItems(data).length > 0) {
              await cache.put(cacheKey, new Response(JSON.stringify(data), {
                headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=21600" }
              }));
            }
          }
          upstreamRequestCount++;
          const rowCount = collectItems(data).length;

          // 950 是保守阈值：即使上游截断在 1,000 条，也会触发拆分。
          if (!isLatest && rowCount >= 950) {
            const startMs = Date.parse(chunk.start.replace(" ", "T") + "Z");
            const endMs = Date.parse(chunk.end.replace(" ", "T") + "Z");
            if (depth >= 10 || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs - startMs < 2000) {
              throw new Error("历史接口返回 " + rowCount + " 条，已达到拆分精度上限；为避免漏数，本次不标记为完整");
            }
            const midpoint = Math.floor(((startMs + endMs) / 2) / 1000) * 1000;
            const leftEnd = new Date(midpoint - 1000).toISOString().slice(0, 19).replace("T", " ");
            const rightStart = new Date(midpoint).toISOString().slice(0, 19).replace("T", " ");
            splitRequestCount++;
            await new Promise(resolve => setTimeout(resolve, 250));
            const left = await fetchRange({ start: chunk.start, end: leftEnd }, depth + 1);
            await new Promise(resolve => setTimeout(resolve, 250));
            const right = await fetchRange({ start: rightStart, end: chunk.end }, depth + 1);
            return left.concat(right);
          }
          return [data];
        }

        for (let index = 0; index < chunks.length; index++) {
          const found = await fetchRange(chunks[index]);
          results.push(...found);
          if (index < chunks.length - 1) await new Promise(resolve => setTimeout(resolve, 500));
        }

        // 上游响应可能是数组，也可能包在 data/list/records 等字段中。
        // 统一展开，避免“上游有数据但解析后为0期”。
        function collectItems(value, depth = 0) {
          if (depth > 6 || value == null) return [];
          if (Array.isArray(value)) {
            return value.flatMap(item => collectItems(item, depth + 1));
          }
          if (typeof value !== "object") return [];
          const keys = Object.keys(value);
          const looksLikeRow = keys.some(k =>
            /^(draw_number|drawNumber|drawNbr|issue|period|expect)$/i.test(k)
          ) || keys.some(k => /^canada28_num_?[123]$/i.test(k));
          if (looksLikeRow) return [value];
          const containers = ["data", "rows", "items", "list", "records", "result", "results", "latest", "last", "current"];
          for (const key of containers) {
            if (value[key] != null) {
              const found = collectItems(value[key], depth + 1);
              if (found.length) return found;
            }
          }
          return [];
        }

        function pick(item, names) {
          for (const name of names) {
            if (item[name] !== undefined && item[name] !== null && item[name] !== "") {
              return item[name];
            }
          }
          return undefined;
        }

        const upstreamItems = results.flatMap(x => collectItems(x));
        const map = new Map();
        let skippedRows = 0;

        for (const item of upstreamItems) {
          const issue = pick(item, [
            "draw_number", "drawNumber", "drawNbr", "issue", "period",
            "expect", "draw_no", "drawNo", "number_id"
          ]);

          let values = pick(item, [
            "n", "numbers", "open_code", "openCode", "draw_result", "code"
          ]);
          let n1 = pick(item, ["canada28_num_1", "canada28_num1", "num_1", "number1", "n1", "first"]);
          let n2 = pick(item, ["canada28_num_2", "canada28_num2", "num_2", "number2", "n2", "second"]);
          let n3 = pick(item, ["canada28_num_3", "canada28_num3", "num_3", "number3", "n3", "third"]);

          // The live source may already return normalized rows: { issue, time, n: [a,b,c], sum }.
          // Accept that shape directly; otherwise parse the source's legacy number fields.
          if ((n1 === undefined || n2 === undefined || n3 === undefined) && Array.isArray(values) && values.length >= 3) {
            [n1, n2, n3] = values.slice(0, 3);
          } else if ((n1 === undefined || n2 === undefined || n3 === undefined) && values !== undefined) {
            const parts = String(values).match(/\d+/g);
            if (parts && parts.length >= 3) [n1, n2, n3] = parts.slice(0, 3);
          }

          const nums = [n1, n2, n3].map(v => Number(v));
          if (issue == null || !nums.every(v => Number.isInteger(v) && v >= 0 && v <= 9)) {
            skippedRows++;
            continue;
          }

          const row = {
            issue: String(issue),
            time: String(pick(item, ["draw_date", "drawAt", "draw_time", "drawTime", "time", "date"]) ?? ""),
            n: nums,
            sum: Number(pick(item, ["canada28_result", "sum", "total", "result"]) ?? nums.reduce((a, b) => a + b, 0))
          };

          map.set(row.issue, row);
        }

        const rows = [...map.values()].sort(
          (a, b) => Number(b.issue) - Number(a.issue)
        );

        return json({
          ok: true,
          rows,
          scannedMonths: chunks.length,
          upstreamRequests: upstreamRequestCount,
          autoSplitRanges: splitRequestCount,
          monthsWithData: results.filter(x => collectItems(x).length > 0).length,
          upstreamRows: upstreamItems.length,
          skippedRows,
          sampleFields: upstreamItems[0] ? Object.keys(upstreamItems[0]) : [],
          from,
          to
        });

      } catch (err) {
        return json({
          ok: false,
          error: err?.message || "获取开奖数据失败"
        }, 502);
      }
    }

    return env.ASSETS.fetch(request);
  }
};

function normalizeRows(value) {
  function collect(v, depth = 0) {
    if (depth > 6 || v == null) return [];
    if (Array.isArray(v)) return v.flatMap(x => collect(x, depth + 1));
    if (typeof v !== "object") return [];
    const keys = Object.keys(v);
    if (keys.some(k => /^(draw_number|drawNumber|drawNbr|issue|period|expect)$/i.test(k)) || keys.some(k => /^canada28_num_?[123]$/i.test(k))) return [v];
    for (const key of ["data","rows","items","list","records","result","results","latest","last","current"]) {
      if (v[key] != null) { const found = collect(v[key], depth + 1); if (found.length) return found; }
    }
    return [];
  }
  const pick = (item, names) => { for (const name of names) if (item[name] !== undefined && item[name] !== null && item[name] !== "") return item[name]; };
  const map = new Map();
  for (const item of collect(value)) {
    const issue = pick(item, ["draw_number","drawNumber","drawNbr","issue","period","expect","draw_no","drawNo","number_id"]);
    let values = pick(item, ["n","numbers","open_code","openCode","draw_result","code"]);
    let a = pick(item, ["canada28_num_1","canada28_num1","num_1","number1","n1","first"]);
    let b = pick(item, ["canada28_num_2","canada28_num2","num_2","number2","n2","second"]);
    let c = pick(item, ["canada28_num_3","canada28_num3","num_3","number3","n3","third"]);
    if ((a === undefined || b === undefined || c === undefined) && Array.isArray(values) && values.length >= 3) [a,b,c] = values.slice(0,3);
    else if ((a === undefined || b === undefined || c === undefined) && values !== undefined) {
      const parts = String(values).match(/\d+/g);
      if (parts && parts.length >= 3) [a,b,c] = parts.slice(0,3);
    }
    const n = [a,b,c].map(Number);
    if (issue == null || !n.every(x => Number.isInteger(x) && x >= 0 && x <= 9)) continue;
    map.set(String(issue), { issue: String(issue), time: String(pick(item, ["draw_date","drawAt","draw_time","drawTime","time","date"]) ?? ""), n, sum: Number(pick(item, ["canada28_result","sum","total","result"]) ?? n.reduce((x,y)=>x+y,0)) });
  }
  return [...map.values()].sort((a,b)=>Number(b.issue)-Number(a.issue));
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*"
    }
  });
}
