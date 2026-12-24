# 加拿大28龙虎网页（Cloudflare Workers 免费版）

这个版本将原来的 Express 服务改为 Cloudflare Workers，并用静态资源托管前端。
API Key 只放在 Cloudflare 的 Secret 中，不会写进网页代码。

## 部署前
1. 到开奖 API 服务商后台撤销曾经在截图中露出的旧 Key，重新生成新 Key。
2. 不要把新 Key 发到聊天或 GitHub 仓库。

## 上传到 GitHub
将本文件夹中的 `src/`、`public/`、`wrangler.json` 上传到你连接 Render 的同一个 GitHub 仓库中的 `canada28-deploy/` 目录（可覆盖旧文件）。
确保目录结构是：
- canada28-deploy/wrangler.json
- canada28-deploy/src/index.js
- canada28-deploy/public/index.html

## Cloudflare 部署
1. 登录 https://dash.cloudflare.com/
2. 打开 Workers & Pages → Create application → Workers。
3. 选择 Import a repository，连接 GitHub 并选择 `canada28-dashboard` 仓库。
4. Root directory 填 `canada28-deploy`。
5. Deploy command 填 `npx wrangler deploy`。如果页面要求 Build command，可留空；若不允许留空，填 `npm install`。
6. 部署完成后，打开 Worker → Settings → Variables and Secrets → Add。
7. 添加以下变量：
   - `CANADA28_API_BASE`（Text）：`https://www.pc28.work`
   - `CANADA28_API_KEY`（Secret）：填你刚重新生成的 API Key
8. 如果 API 服务商文档给出的认证头/路径与默认值不同，再按文档添加：
   - `CANADA28_KEY_HEADER`（Text，默认 `X-Api-Key`）
   - `CANADA28_KEY_PREFIX`（Text，默认空）
   - `CANADA28_DATA_PATH`（Text，默认 `/api/kj?format=json&nbr=1`）
   - `CANADA28_HISTORY_PATH`（Text，默认 `/api/kj?format=json&nbr=100`）
9. 保存并 Deploy。打开 Worker 的 `workers.dev` 地址，网页会自动加载。

## 免费额度
Cloudflare Workers Free 当前包含每天 100,000 次请求；超出免费额度时请求会受限。请在 Cloudflare 账户中确认当前显示的计划和额度。

## 重要说明
本包只完成 Cloudflare 运行环境适配。上游 API 的域名、路径、认证头和返回 JSON 字段仍需以你的 API 服务商实际文档/测试结果为准；部署成功不等于开奖接口已验证成功。
