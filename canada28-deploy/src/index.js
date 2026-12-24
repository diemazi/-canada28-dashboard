export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({ ok: true, source: "jnd28-kj.net" });
    }

    if (url.pathname === "/api/archive" || url.pathname === "/api/latest") {
      try {
        const today = new Date();
        const isLatest = url.pathname === "/api/latest";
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

        // 逐月串行请求，避免同时请求数十个月触发 jnd28-kj.net 的 HTTP 429 限流。
        // 每个月缓存 6 小时；新开奖由 /api/latest 单独补充。
        const cache = caches.default;
        const results = [];
        for (let index = 0; index < chunks.length; index++) {
          const chunk = chunks[index];
          // 上游历史接口示例使用 %20 编码日期中的空格；
          // 不使用 URLSearchParams（它会把空格编码成 +），避免上游解析不一致。
          const apiUrl = "https://jnd28-kj.net/api/search?start_date=" +
            encodeURIComponent(chunk.start) + "&end_date=" +
            encodeURIComponent(chunk.end);
          const cacheKey = new Request(apiUrl, { method: "GET" });
          let data = null;
          const cached = await cache.match(cacheKey);
          if (cached) {
            const cachedData = await cached.json();
            // 空数组可能是上游临时无数据时产生的旧缓存，不能长期沿用。
            if (Array.isArray(cachedData) && cachedData.length > 0) {
              data = cachedData;
            } else {
              await cache.delete(cacheKey);
            }
          }
          if (data === null) {
            let response;
            for (let attempt = 0; attempt < 4; attempt++) {
              response = await fetch(apiUrl, {
                headers: {
                  "Accept": "application/json",
                  "User-Agent": "Canada28Dashboard/1.0"
                }
              });
              if (response.status !== 429 && response.status < 500) break;
              if (attempt < 3) {
                const waitMs = Math.min(15000, 2000 * (2 ** attempt));
                await new Promise(resolve => setTimeout(resolve, waitMs));
              }
            }
            if (!response.ok) {
              throw new Error("开奖接口返回 HTTP " + response.status + "（已自动重试）");
            }
            data = await response.json();
            if (!Array.isArray(data)) {
              throw new Error("开奖接口返回格式不是数组");
            }
            // 只有确实有开奖记录时才缓存；空数组不缓存，避免空结果锁死6小时。
            if (data.length > 0) {
              const cacheResponse = new Response(JSON.stringify(data), {
                headers: {
                  "content-type": "application/json; charset=utf-8",
                  "cache-control": "public, max-age=21600"
                }
              });
              await cache.put(cacheKey, cacheResponse);
            }
          }
          results.push(data);
          if (index < chunks.length - 1 && !cached) {
            await new Promise(resolve => setTimeout(resolve, 1200));
          }
        }

        const map = new Map();

        for (const item of results.flat()) {
          const issue = item.draw_number ?? item.drawNbr ?? item.drawNumber;
          const n1 = Number(item.canada28_num_1 ?? item.n1);
          const n2 = Number(item.canada28_num_2 ?? item.n2);
          const n3 = Number(item.canada28_num_3 ?? item.n3);

          if (issue == null || ![n1, n2, n3].every(Number.isFinite)) {
            continue;
          }

          const row = {
            issue: String(issue),
            time: String(item.draw_date ?? item.drawAt ?? ""),
            n: [n1, n2, n3],
            sum: Number(item.canada28_result ?? item.sum ?? (n1 + n2 + n3))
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
          monthsWithData: results.filter(x => x.length > 0).length,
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
