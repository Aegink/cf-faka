# CF-Faka · 发卡系统

运行在 **Cloudflare Workers** 上的自动发卡系统，同时支持 **Docker** 自托管。前端使用 React + [shadcn/ui](https://ui.shadcn.com)，后端使用 [Hono](https://hono.dev)。同一套代码，两种部署方式。

支持从 **独角数卡（dujiaoka）**、**异次元发卡（acg-faka）**、**Dujiao-Next** 迁移数据：填写原系统的数据库连接信息（Dujiao-Next 的 SQLite 版直接选择 `dujiao.db` 文件），点击开始即可迁移分类、商品、卡密、优惠券、历史订单和支付配置。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/haradakashiwa/cf-faka)

[![Telegram](https://img.shields.io/badge/Telegram-交流群-26A5E4?logo=telegram&logoColor=white)](https://t.me/cf_faka) 交流群：https://t.me/cf_faka

## 截图

![商城首页](docs/screenshots/home.png)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/product.png" alt="商品详情"><p align="center">商品详情：批发价、优惠码、多种支付方式</p></td>
    <td width="50%"><img src="docs/screenshots/order.png" alt="订单与卡密"><p align="center">订单页：自动发货，一键复制 / 下载卡密</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-dashboard.png" alt="仪表盘"><p align="center">仪表盘：销售额、订单与近 14 日趋势</p></td>
    <td width="50%"><img src="docs/screenshots/admin-orders.png" alt="订单管理"><p align="center">订单管理：筛选、补单、人工发货</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/admin-design.png" alt="商城装修"><p align="center">商城装修：拖拽组件、实时预览</p></td>
    <td width="50%"><img src="docs/screenshots/admin-migrate.png" alt="数据迁移"><p align="center">数据迁移：独角数卡 / 异次元发卡 / Dujiao-Next</p></td>
  </tr>
</table>

<p align="center"><img src="docs/screenshots/mobile.png" alt="手机端" width="300"><br>手机端</p>

> 截图中的商店、商品和订单均为演示数据。

## 功能

- **前台**：分类筛选、搜索、商品详情、批发价（买得越多越便宜）、优惠码、买家自定义输入（如“充值账号”）、查询密码、订单查询、本机订单记录
- **发货**：自动发卡（并发安全，不会重复发卡）、循环卡密、人工发货、库存不足时自动挂起并提醒管理员
- **支付**：易支付（彩虹易支付等兼容 epay 协议的平台）、支付宝当面付（RSA2）、Epusdt（USDT-TRC20）
- **邮件**：SMTP 发送卡密给买家，并向管理员提醒待处理订单（Workers 用 `worker-mailer`，Docker 用 `nodemailer`）
- **后台**：仪表盘、订单（手动补单 / 人工发货 / 重新发货）、分类、商品、卡密（批量导入、去重、导出）、优惠券（批量生成）、支付通道、系统设置、数据迁移
- **商城装修**：首页由组件拼成（横幅、公告、商品列表、图片广告、服务保障、图文、HTML、间距），可以从组件库拖进实时预览，也可以拖动排序；点击预览中的组件即可编辑，支持撤销重做，改完点「发布」才对买家生效
- **下单验证**：可以开启 Cloudflare Turnstile 人机验证，防止机器人刷单、占库存、刷优惠券
- **零配置**：数据表在第一次请求时自动建好；首次打开 `/admin` 时创建管理员账号；JWT 密钥自动生成

## 部署方式一：Cloudflare 一键部署（推荐）

1. 点击上方 **Deploy to Cloudflare** 按钮，授权 GitHub 后确认即可。Cloudflare 会自动创建：
   - D1 数据库（`DB`）：存储全部业务数据
   - KV 命名空间（`KV`）：存储上传的图片
   - Cron 触发器：每 5 分钟清理一次过期订单
2. 部署完成后访问 `https://<你的域名>/admin`，创建管理员账号。
3. 在「支付通道」添加支付方式，在「系统设置」填写站点信息和 SMTP。

整个过程不需要 R2，也不需要绑定信用卡，免费套餐就能用。

### 手动部署到 Cloudflare

```bash
npm install
npx wrangler login
npm run deploy        # 构建前端并部署；D1 / KV 会自动创建
```

如果你的 wrangler 版本不支持自动创建资源，先手动创建，再把 ID 填到 `wrangler.jsonc`：

```bash
npx wrangler d1 create cf-faka          # 填到 d1_databases[0].database_id
npx wrangler kv namespace create KV     # 填到 kv_namespaces[0].id
```

## 部署方式二：Docker

```bash
docker compose up -d --build
# 访问 http://服务器IP:3000/admin
```

或者直接运行：

```bash
docker build -t cf-faka .
docker run -d --name cf-faka -p 3000:3000 -v $(pwd)/data:/app/data cf-faka
```

- 数据保存在 `./data` 目录：`faka.db` 是 SQLite 数据库，`uploads/` 是上传的图片。备份这个目录即可。
- 镜像基于 Node 24，使用内置的 `node:sqlite`，没有原生依赖，arm64 / amd64 都能用。
- 放在 Nginx / Caddy 后面时，请转发 `Host` 和 `X-Forwarded-Proto` 请求头，或者在「系统设置 → 站点地址」里填写完整的 https 地址（支付回调地址由它生成）。

环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `DATA_DIR` | `/app/data` | 数据库和上传文件的目录 |
| `STATIC_DIR` | `/app/dist/client` | 前端静态文件目录 |

## 从独角数卡 / 异次元发卡 / Dujiao-Next 迁移

后台 →「数据迁移」：

1. 选择数据源：**独角数卡**（v2.x，默认表前缀为空）、**异次元发卡**（默认表前缀 `acg_`）或 **Dujiao-Next**（见下文）。
2. 填写原系统的 MySQL 主机、端口、用户名、密码、数据库名，点「测试连接」，确认各表的数据量。
3. 填写「旧站点地址」，用来补全商品图片的相对路径。可以勾选「下载商品图片到本系统」，这样旧站关闭后图片仍然能显示。
4. 点「开始迁移」。迁移会分成许多小批次执行（适配 Workers 单次请求的限制），页面上会显示进度。迁移完成前不要关闭页面。

| 数据 | 独角数卡 | 异次元发卡 |
| --- | --- | --- |
| 分类 | `goods_group` ✅ | `category` ✅（只迁移主站，不含分站） |
| 商品（保留原 ID、价格、批发价、限购、附加输入、手动库存） | `goods` ✅ | `commodity` ✅ |
| 卡密（默认只迁移未售出的，可勾选包含已售） | `carmis` ✅（含循环卡密） | `card` ✅ |
| 优惠券（剩余次数、适用商品） | `coupons` + `coupons_goods` ✅ | `coupon` ✅ |
| 历史订单（含已发卡密，买家可以继续查单） | `orders` ✅ | `order` ✅ |
| 支付配置（易支付 / 支付宝当面付 / Epusdt） | `pays` ✅ 导入后默认停用 | ❌ 异次元的支付配置存在插件文件里，需要手动添加 |

注意事项：

- 迁移会**清空**本系统现有的分类、商品、卡密、优惠券（勾选迁移订单时也会清空订单）。原商品 ID 会保留，所以商品链接 `/product/<id>` 和原来一致。
- 原数据库需要允许远程连接。Cloudflare Workers 的出口 IP 不固定，建议新建一个**只读账号**，迁移期间临时开放，迁移完再关掉。
- **MySQL 8**：默认的 `caching_sha2_password` 认证方式在非 SSL 连接下需要勾选「允许获取服务器公钥」，也可以勾选「使用 SSL 连接」。在 Workers 上使用 SSL 时会校验服务器证书，自签证书会连接失败，这种情况请用前一个选项。
- 迁移完成后，请到「支付通道」核对并启用支付配置，并把支付平台的回调地址改成新地址：`https://<新域名>/api/pay/notify/<通道ID>`（后台列表里可以直接复制）。
- 如果 Workers 无法连接你的数据库（比如数据库只监听内网），可以先在能访问数据库的机器上用 Docker 部署本系统完成迁移，再用 `wrangler d1 execute` 导入，或者直接用 Docker 版本运营。

### Dujiao-Next

Dujiao-Next（Go 版）只支持 SQLite 和 PostgreSQL，不支持 MySQL，所以迁移方式和上面两个不同：

- **SQLite（默认）**：在迁移页面选择 Dujiao-Next 目录下的 `db/dujiao.db` 文件。文件在浏览器里直接读取（sql.js），转换后的数据分批提交到服务器，**原数据库不需要开放远程连接，原始文件也不会被上传**。复制文件前请先停止 Dujiao-Next 服务，确保最新数据已经从 `dujiao.db-wal` 合并进来。
- **PostgreSQL**：和 MySQL 一样，填写连接信息，由服务端直接连接读取。

两个系统的区别，以及迁移时的处理方式：

| Dujiao-Next | 迁移后 |
| --- | --- |
| 多规格商品（SKU） | 每个规格拆成一个独立商品，名称为「商品名 - 规格」。排序最靠前的规格沿用原商品 ID，其余规格的 ID 为 `1000000 + sku_id`。卡密、订单、优惠券的适用范围都会对应到拆分后的商品 |
| 多级分类 | 合并为一级，子分类显示为「父分类 / 子分类」 |
| 多语言名称和描述 | 优先取 zh-CN，其次 zh-TW、en-US |
| Markdown 商品详情 | 转换成 HTML |
| 父子订单 | 每个子订单对应一个订单。只有一个商品的订单沿用买家看到的父订单号 |
| 游客查询密码（单向加密） | 无法迁移，买家可以凭邮箱查询历史订单 |
| 会员订单 | 联系方式取会员的注册邮箱 |
| 支付通道 | 迁移易支付 v1、支付宝官方、Epusdt，导入后默认停用；易支付 v2（RSA）、Stripe、PayPal 等不支持 |
| 优惠券的最低消费、最高抵扣、每人限用 | 本系统没有这些限制，迁移时会忽略 |

## 下单验证（Cloudflare Turnstile）

后台 →「系统设置」→「下单验证」：打开开关，填写在 [Cloudflare 控制台 → Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile) 创建的 Site Key 和 Secret Key。开启后，买家需要先通过验证才能点「立即购买」，服务端会调用 Cloudflare 校验每一个 token。Secret Key 只保存在服务端，不会返回给前台。

本地测试可以用官方测试密钥：Site Key `1x00000000000000000000AA`，Secret Key `1x0000000000000000000000000000000AA`（总是通过）。

## 商城装修中的 HTML 组件

HTML 组件有两种运行方式：

- **嵌入页面**：代码直接插入页面，可以使用主题的 CSS 变量（如 `var(--primary)`）和固定定位（例如悬浮客服按钮）。`<script>` 只在发布后的前台运行，在装修预览里不会执行，避免脚本影响编辑器。这些脚本拥有和本站一样的权限，只应该粘贴可信来源的代码。
- **沙箱隔离**：代码在隔离的 iframe 中运行，高度会自动适应内容，读取不到本站的 Cookie 和登录信息，适合嵌入第三方代码；脚本在预览中也会执行。

组件自带模板：悬浮客服按钮、活动倒计时、视频嵌入、带样式的卡片。

## 支付配置说明

| 通道 | 需要填写 | 回调 |
| --- | --- | --- |
| 易支付 | 接口地址、商户 ID、商户密钥、支付方式（alipay / wxpay / qqpay，留空进入收银台） | MD5 签名验证 |
| 支付宝当面付 | APPID、应用私钥（PKCS1 / PKCS8 都可以）、**支付宝公钥** | RSA2 验签，生成二维码让买家扫码 |
| Epusdt | Epusdt 地址、API Token | MD5 签名验证 |

所有回调都会校验签名和支付金额，并且是幂等的：同一笔订单重复回调只会发一次货。

## 本地开发

```bash
npm install
npm run dev          # 同时启动 wrangler dev（:8788）和 vite（:5173），vite 会把 /api 代理到 wrangler
# 或者用 Node 运行后端：
npm run dev:node     # 后端运行在 :3000（需要先 npm run build，或者改 vite 的代理地址）
npm run typecheck
```

添加 shadcn 组件：`npx shadcn@latest add <component>`

## 项目结构

```
src/
  server/
    app.ts              Hono 应用（两种平台共用）
    entry.worker.ts     Cloudflare 入口：D1 + KV + worker-mailer + Cron
    entry.node.ts       Docker/Node 入口：node:sqlite + 本地文件 + nodemailer
    platform.ts         平台抽象（DB / Storage / Mail）
    schema.ts           数据库结构（启动时自动迁移）
    routes/             shop.ts 前台 API、admin.ts 后台 API
    services/           订单与发货、邮件、设置、鉴权
    payments/           epay.ts、alipay.ts、epusdt.ts
    migrate/            dujiaoka.ts、acgfaka.ts 迁移
  web/                  React + shadcn/ui 前端
```

金额统一以「分」为单位的整数存储，避免浮点误差。

## 安全说明

- 订单页通过订单令牌（HMAC）访问卡密，令牌只在下单成功、支付跳转回来或查单验证通过后发放。
- 买家下单时如果没有设置查询密码，任何人用订单号或联系方式就能查到卡密（独角数卡也是这样）。建议提醒买家设置查询密码。
- 后台登录目前没有限制失败次数。建议使用强密码，或者用 Cloudflare Access / WAF 保护 `/admin` 和 `/api/admin`。
