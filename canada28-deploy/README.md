# 加拿大28三组龙虎网页（部署模板）

## 重要说明
这是一个可部署的前后端模板，不是已经上线的网站。**尚未接入或验证任何具体供应商**，因此目前不会显示真实开奖。不要把未验证的 API 地址或密钥填入生产环境。

## 需要从 API 供应商取得的资料
1. API 基础地址（`CANADA28_API_BASE`）
2. API Key
3. Key 的认证方式：请求头名称（通常是 `Authorization` 或 `X-API-Key`）及前缀（通常 `Bearer ` 或空）
4. 最新开奖 endpoint 路径
5. 历史开奖 endpoint 路径及参数
6. 返回 JSON 示例（需包含期号、三位号码、开奖时间）

已按 PC28.work 文档配置默认值：`https://www.pc28.work`、`X-Api-Key` 请求头、`/api/kj?format=json&nbr=1` 最新期、`/api/kj?format=json&nbr=100` 历史。前端解析文档示例中的 `items[]`、`drawNbr`、`number`、`sum`。如供应商返回结构有变化，仍需按实际响应调整。

## 部署到 Render
1. 先在 [PC28.work 账号/API Key 页面](https://www.pc28.work/login?redirect=/app) 注册或登录，并在“我的”中生成 API Key（文档说 Key 明文只显示一次）。不要把 Key 发给任何人。\n2. 将本文件夹内容推送到你自己的 GitHub 仓库。
3. 在 Render 创建 **Web Service**，连接仓库，Runtime 选 Node。
4. Build Command 填 `npm install`；Start Command 填 `npm start`。
5. 在 Environment 设置以下变量：
   - `CANADA28_API_BASE`：默认 `https://www.pc28.work`
   - `CANADA28_API_KEY`：你的密钥（仅服务器端）
   - `CANADA28_KEY_HEADER`：默认 `X-Api-Key`
   - `CANADA28_KEY_PREFIX`：留空
   - `CANADA28_DATA_PATH`：默认 `/api/kj?format=json&nbr=1`
   - `CANADA28_HISTORY_PATH`：默认 `/api/kj?format=json&nbr=100`
6. 部署后先打开 `/api/health`，确认 `configured: true`，再打开首页检查真实数据。

## 本地测试
Node.js 20+：
```bash
npm install express
npm start
```
访问 http://localhost:3000

## 安全
- 不要把 API Key 写入 `public/` 文件或前端 JavaScript。
- 不要把密钥发到公开聊天、公开仓库或截图。
- API 使用方应确认服务商合法性、数据来源、使用许可、稳定性与费用。
