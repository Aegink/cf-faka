# CF-Faka · 发卡系统

**零成本、零运维的自动发卡系统。** 一键部署到 Cloudflare Workers（免费套餐即可运行，不需要服务器、不需要绑卡），也可以用 Docker 自托管。React + [shadcn/ui](https://ui.shadcn.com) 打造的现代界面，[Hono](https://hono.dev) 驱动的后端，一套代码两种部署。

从 **独角数卡**、**异次元发卡**、**Dujiao-Next** 搬家只要填一下数据库；还能**对接上游货源自动采购**、**向下游供货**，一个人就能运营一张货源网络。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/haradakashiwa/cf-faka)

[![Telegram](https://img.shields.io/badge/Telegram-交流群-26A5E4?logo=telegram&logoColor=white)](https://t.me/cf_faka) 交流群：https://t.me/cf_faka

## ✨ 亮点

| | |
| --- | --- |
| ☁️ **一键上云，零成本运行** | 点一下按钮部署到 Cloudflare Workers，D1 数据库、KV 存储、定时任务自动创建，免费套餐即可运行，全球边缘节点加速。也支持 Docker 一行命令部署 |
| 🔄 **无缝搬家** | 填好旧系统的数据库就能把分类、商品、卡密、优惠券、历史订单、支付配置整站迁移过来，支持独角数卡、异次元发卡、Dujiao-Next（SQLite 文件直接在浏览器里读取） |
| 🔗 **对接上游货源，自动采购** | 接入 Dujiao-Next / 异次元发卡 / CF-Faka 上游，一键导入商品，买家付款后自动向上游采购并发货；一个商品可绑定多个货源，**一家失败自动切换下一家**；进价、库存自动同步，售价可跟随进价自动调整 |
| 🤝 **向下游供货** | 给代理、分站开通 API 账号，按折扣或单品定价供货，预存余额扣款、自动发卡，支持幂等下单、IP 白名单、余额流水 |
| 🧩 **多规格商品** | 单选规格（月卡 / 季卡 / 年卡）各自定价、各自库存；多选附加项按需加价；每个规格都可以独立用卡密、人工或上游货源发货 |
| 🎨 **可视化商城装修** | 拖拽组件搭建首页，实时预览电脑 / 平板 / 手机效果，主题色、深色模式、自定义 HTML 与 CSS，撤销重做，发布前买家看不到 |
| 🔔 **多渠道推送** | 新订单、待发货、库存预警、上游采购失败……通过 Telegram、Bark、邮件即时通知，可按商品分别订阅 |
| 🛡️ **安全可靠** | 原子化分配卡密不会重复发货，支付回调验签 + 金额校验 + 幂等，Cloudflare Turnstile 防刷单，API Key 仅存哈希，订单令牌保护卡密 |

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

## 功能一览

- **前台商城**：分类与搜索、多规格与附加项、批发价、优惠码、买家自定义输入（如“充值账号”）、查询密码、订单查询、本机订单记录，适配手机
- **发货**：卡密自动发货（并发安全）、循环卡密、人工发货、上游货源自动采购；库存不足或采购失败时挂起并推送提醒，补货后一键重新发货
- **支付**：易支付（彩虹易支付等 epay 协议）、支付宝当面付（RSA2）、Epusdt（USDT-TRC20）、内置 USDT / TRX 链上收款（金额尾数识别，无需第三方服务），回调验签与金额校验
- **货源管理**：对接上游、浏览并一键导入上游商品、多货源按优先级容灾、进价与库存定时同步、售价跟随进价、采购记录与重试
- **供货 API**：下游客户、余额充值与流水、可采购商品、折扣与单品价、API Key 管理、内置接入文档
- **推送管理**：Telegram / Bark / 邮件，按事件与商品订阅，发送测试与推送记录
- **商城装修**：横幅、公告、商品列表、图片广告、服务保障、图文、HTML（嵌入 / 沙箱）、间距等组件，拖拽排序与实时预览
- **后台**：仪表盘、订单（补单 / 人工发货 / 重新采购）、分类、商品与规格、卡密（按规格导入、去重、导出）、优惠券（批量生成）、支付通道、系统设置、数据迁移
- **邮件**：SMTP 发送卡密给买家（Workers 用 `worker-mailer`，Docker 用 `nodemailer`）
- **零配置**：数据表在第一次请求时自动建好并自动升级；首次打开 `/admin` 时创建管理员账号；密钥自动生成

## 部署方式一：Cloudflare 一键部署（推荐）

1. 点击上方 **Deploy to Cloudflare** 按钮，授权 GitHub 后确认即可。Cloudflare 会自动创建：
   - D1 数据库（`DB`）：存储全部业务数据
   - KV 命名空间（`KV`）：存储上传的图片
   - Cron 触发器：每 5 分钟清理过期订单、处理上游采购、同步货源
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
| `TRUST_PROXY` | 不设置 | 部署在 Nginx / Caddy 等反向代理之后时设为 `1`，系统才会从 `X-Forwarded-For` / `X-Real-IP` 读取买家 IP。直接对外暴露端口时**不要**设置，否则这两个请求头可以伪造（会影响订单 IP 记录和供货 API 的 IP 白名单） |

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

## 多规格商品

在「商品管理」点商品右侧的「规格与货源」：

- **规格（单选）**：买家必须选一个，如「月卡 / 季卡 / 年卡」。每个规格有自己的售价、库存和发货方式（卡密 / 人工 / 上游货源）。设置规格后，商品列表显示「¥最低价 起」。
- **附加项（多选）**：买家可以勾选任意个，每个附加项在单价上加价，并单独发货，例如「加急处理」「赠送点卡」。
- 卡密在「卡密管理」中按规格分别导入和管理。
- 一个订单会拆成「主规格 + 每个附加项」几个部分分别发货，全部完成后订单才算完成。订单详情里可以看到每部分的发货状态。

## 货源管理（对接上游）

把其他站点当作货源：买家在你这里付款后，系统自动用你在上游的余额采购，并把卡密发给买家。

每种上游协议都是一个**货源插件**，内置三个：

| 插件 | 需要的凭证 | 说明 |
| --- | --- | --- |
| Dujiao-Next | API Key、API Secret | 在上游用户中心申请 API 对接，审核通过后生成密钥。上游异步发货，系统会自动轮询；如果设置了 https 的「站点地址」，还会接收上游回调，发货更快 |
| 异次元发卡 | 商户 ID、商户密钥 | 上游用户中心可以看到。支持「种类」商品（每个种类作为一个可采购条目），暂不支持带 SKU 的商品 |
| CF-Faka | API Key | 上游 CF-Faka 在「供货管理」为你开通的客户密钥 |

> 原版独角数卡（dujiaoka）没有对接 API，也没有账户余额体系，无法作为货源，请让上游升级到 Dujiao-Next。

使用步骤：

1. 后台 →「货源管理」→ 添加货源，在下拉框中**选择货源插件**（上游站点使用的系统），填写上游地址和凭证，设置**加价规则**（按百分比或固定加价），点「测试连接」查看余额。右上角「货源插件」可以查看已安装的插件。
2. **一键导入**：点「浏览商品」，勾选一个或多个上游商品导入到某个分类。售价按加价规则计算，并自动跟随进价。
3. **绑定已有商品**：在商品的「规格与货源」里，把商品本身或某个规格、附加项绑定到一个或多个货源。
4. **多货源容灾**：同一个目标可以绑定多个货源，并调整顺序。系统按顺序采购：余额不足、无库存、商品下架等明确失败会**立即切换下一个货源**；网络错误、限流等临时错误会在同一个货源上按退避间隔重试。
5. **自动同步**：每 10 分钟同步一个货源的进价、库存和上架状态。开启「跟随进价」的绑定会按加价规则自动更新售价。也可以手动点「同步」。
6. 所有货源都失败时，订单保持「待发货」，并推送「上游采购失败」。处理后在订单详情点「重新采购」。

每次采购都使用唯一的幂等单号，网络超时后重试不会重复扣上游的钱。

### 开发货源插件

想对接其他系统？新增一个插件即可，不需要改动订单、同步、容灾等逻辑。

1. 在 `src/server/upstream/plugins/` 下新建文件，导出一个 `UpstreamPlugin`：

```ts
import type { UpstreamPlugin } from "../types";

export const myPlugin: UpstreamPlugin = {
  id: "my-system",            // 唯一标识，保存在货源记录中，发布后不要修改
  name: "某某发卡",
  version: "1.0.0",
  description: "一句话介绍，显示在下拉框下方",
  help: "告诉用户去上游哪里获取凭证、怎么扣款",
  fields: [                   // 后台表单按这里自动生成并校验
    { key: "token", label: "API Token", type: "password", required: true },
    { key: "mode", label: "模式", type: "select", default: "a", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
  ],
  create: ({ baseUrl, config }) => ({
    async test() { return { name: "上游站点名", balance: "100.00" }; },
    async catalog() { return [/* UpstreamItem[]：ref、name、cost（分）、stock（-1 不限）… */]; },
    async purchase(input) { /* 用 input.orderNo 作为幂等单号下单 */ return { state: "delivered", content: "卡密", remote: "上游单号" }; },
    async query(input) { /* 查询 input.remote 的发货结果 */ return { state: "pending", remote: input.remote }; },
  }),
  // 可选：上游会回调通知时，校验签名并返回上游单号
  // async callback({ config }, req) { return { remote: "上游单号" }; },
};
```

2. 在 `src/server/upstream/index.ts` 的 `PLUGINS` 数组中加入它，重新部署后就会出现在下拉框里。

`purchase` / `query` 的返回值决定后续处理：

| 返回 | 含义 | 系统的处理 |
| --- | --- | --- |
| `delivered` | 已拿到卡密 | 发货 |
| `pending` | 上游已接单、还没发货 | 定时调用 `query` 查询 |
| `retry` | 临时错误（网络、限流） | 在同一个货源上按退避间隔重试 |
| `failed` | 明确失败（余额不足、缺货、下架） | 立即切换下一个货源 |

完整的类型定义和注释见 `src/server/upstream/types.ts`，内置插件可以作为参考。

## 推送管理

后台 →「推送管理」添加推送渠道：

- **Telegram**：填写 Bot Token 和 Chat ID。国内服务器可以填写 API 反代地址。
- **Bark**：填写 Device Key。可选自建服务器、分组、铃声。
- **邮件**：填写收件邮箱，通过「系统设置」里的 SMTP 发送。

每个渠道可以选择订阅的事件：新订单、待人工发货、库存不足挂起、库存预警（可设阈值）、供货客户下单、上游采购失败。还可以只推送**指定商品**（单个或多个）。保存前可以先「发送测试」；「推送记录」里能看到每条推送是否成功。

## 供货 API

本站可以作为上游，给下游客户（其他发卡站、代理）供货。客户先向你预付余额，再通过 API 下单：下单时直接从余额扣款，自动发货的商品会在接口返回中带上卡密。

后台 →「供货管理」：

1. 打开右上角的「供货 API」开关（默认关闭，关闭时所有 API 请求都会被拒绝）。
2. 新增客户，设置**默认供货折扣**（按零售价的百分比，如 90 表示 9 折）。保存后会显示 **API Key，只显示这一次**：系统只保存密钥的 SHA-256 哈希，丢失后只能重置。
3. 在「商品与价格」里勾选可以采购的商品，也可以给单个商品填写**固定供货价**，覆盖折扣价；或者直接开启「开放全部商品」。
4. 在「余额」里为客户充值或扣除。每次变动（充值、扣除、采购、退款）都会记入**余额流水**。
5. 可选：设置 **IP 白名单**，并随时停用客户或重置密钥。

把页面上的「API 文档」标签发给客户即可接入。接口要点：

- 地址：`https://你的域名/api/supply/v1`，认证头为 `Authorization: Bearer <API Key>`，金额单位为分。
- 接口：`GET /balance`、`GET /products`、`GET /products/{id}`、`POST /orders`、`GET /orders/{order_no}`、`GET /orders?out_trade_no=…`、`GET /orders`。
- 下单时传入客户自己的订单号 `out_trade_no`。同一个订单号重复请求不会重复扣款，网络超时后可以放心重试。
- 扣款是原子操作，并发下单也不会把余额扣成负数。如果扣款后库存被抢光，订单会标记为失败并**自动退款**。
- 人工发货的商品下单后状态为 `paid`，在后台人工发货后，客户可以通过查询接口拿到发货内容。
- 供货订单会出现在「订单管理」里，支付方式显示为「供货余额 · 客户名」，也会计入仪表盘统计。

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
| USDT / TRX 收款（TRON 链上监听） | 收款币种、收款地址、汇率、**TronGrid API Key** | 系统直接查询链上到账，按精确金额匹配订单，见下文 |

所有回调都会校验签名和支付金额，并且是幂等的：同一笔订单重复回调只会发一次货。

### USDT / TRX 链上收款

内置的 TRON 收款通道不需要部署 Epusdt 等第三方服务，钱直接进你自己的钱包：

1. **获取 TronGrid API Key**：前往 [trongrid.io](https://www.trongrid.io) 注册登录，在 Dashboard 中创建 API Key（免费额度每天 10 万次请求）。不带 Key 的请求会被 TronGrid 严格限流，无法正常确认到账。
2. 后台 →「支付通道」→ 添加通道，接口类型选「USDT / TRX 收款（TRON 链上监听）」，填写收款币种（USDT-TRC20 或 TRX）、收款地址（请用自己掌握私钥的钱包，不要用交易所充值地址）、汇率（1 个币 = 多少元）和 API Key。
3. 这类通道**不需要配置回调地址**。

工作原理：

- **金额尾数混淆**：订单金额 ÷ 汇率后向上取整到 0.01，再加上随机尾数（0.0001 ~ 0.0999），同一收款地址同一币种下每笔待支付订单的金额都不相同。买家必须转入**精确金额**，系统靠金额识别是哪笔订单；多转、少转、分笔转账不会自动到账，需要在后台手动补单。
- **本地监听**：系统通过 TronGrid 查询收款地址的入账记录（只认已固化的区块，约 1 分钟确认），按「地址 + 金额 + 时间窗口」匹配订单，每笔交易只会被使用一次。订单过期后金额仍保留 10 分钟，最后一刻转账也能到账。
- **查询时机**：买家停留在订单页时，每个通道约每 8 秒查询一次；Docker 部署另有每 15 秒的后台监听；Cloudflare Workers 由每 5 分钟的定时任务兜底。只有存在待支付订单时才会请求 TronGrid。如果希望 Workers 上买家离开页面后也能更快到账，可以用外部定时器（如 UptimeRobot）每分钟请求一次该通道的 `https://<域名>/api/pay/notify/<通道ID>`，它只会触发一次链上查询。
- 币价波动时请及时调整汇率；TRX 波动较大，建议优先使用 USDT。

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
    routes/             shop.ts 前台 API、admin.ts 后台 API、supply-api.ts 供货 API
    services/           订单与发货（order / fulfill）、规格与库存（catalog）、货源（upstream）、
                        供货（supply）、推送（notify）、邮件、设置、鉴权、人机验证
    payments/           epay.ts、alipay.ts、epusdt.ts、tron.ts（链上收款）
    upstream/           货源插件：types.ts 插件接口、index.ts 插件注册表、
                        plugins/ 下的 dujiao-next.ts、acg-faka.ts、cf-faka.ts
    migrate/            dujiaoka.ts、acgfaka.ts、dujiaonext.ts 迁移
  shared/               浏览器与服务端共用的 Dujiao-Next 数据映射
  web/                  React + shadcn/ui 前端
```

金额统一以「分」为单位的整数存储，避免浮点误差。

## 安全说明

- **卡密访问**：订单页通过订单令牌（HMAC）访问卡密，令牌只在下单成功、支付跳转回来或查单验证通过后发放。
- **防爆破（始终开启）**：订单查询、后台登录、优惠码校验都有失败次数限制，在「系统设置 → 防爆破」中可以调整「多少分钟内失败多少次、锁定多久」，以及订单查询每个 IP 每分钟的最大次数。
  - **订单查询**：失败按 IP 和被查询的订单号/邮箱分别计数，换 IP 也无法继续爆破同一个订单。
  - **后台登录**：失败按 IP 计数，另按用户名以 3 倍阈值计数。最近 30 天在同一 IP 成功登录过的管理员不受用户名锁定影响，避免被他人恶意锁死。
  - **优惠码**：校验和下单时的无效优惠码都会计数。
- **查询结果**：查询密码以 HMAC 哈希保存，校验使用常量时间比较；没有通过验证的订单不会返回任何详情，只提示有几个订单需要查询密码。
- **没设查询密码的订单**：买家下单时如果没有设置查询密码，凭订单号或联系方式就能查到卡密（独角数卡也是这样）。建议提醒买家设置查询密码。
- **后台保护**：管理员请使用强密码。如果想多一层保护，可以用 Cloudflare Access 保护 `/admin` 和 `/api/admin`。
- **Docker 部署**：在反向代理之后时请设置 `TRUST_PROXY=1`，否则防爆破会把所有访客识别为同一个 IP。
