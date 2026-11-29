# stripe-to-epay

**stripe-to-epay** 是一个开箱即用的易支付兼容网关中间件：上游对接 Stripe，下游兼容易支付协议。

## 快速开始


1. 准备 `.env` 配置文件：

```sh
cp .env.example .env
```

1. 生成并设置 `ADMIN_OTP_SECRET` 与 `APP_ENCRYPTION_KEY`：

```sh
# 生成 ADMIN_OTP_SECRET (Node.js)
node -e "const c='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';console.log([...require('crypto').randomBytes(32)].map(x=>c[x%32]).join(''))"

# 生成 ADMIN_OTP_SECRET (Python)
python3 -c "import secrets, base64; print(base64.b32encode(secrets.token_bytes(20)).decode())"

# 生成 APP_ENCRYPTION_KEY (32 字节随机十六进制)
openssl rand -hex 32
```

### 方式一：一键启动

```sh
docker compose up -d
```

### 方式二：连接服务器已有 PostgreSQL

在 `.env` 中填写 `DATABASE_URL` **或** 数据库参数（`DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` / `DB_SSL`），然后启动：

```sh
docker compose -f docker-compose.external-pg.yml up -d
```

启动后通过安全入口访问管理后台（默认 `http://localhost:3000/admin`，若设置了 `ADMIN_PATH` 则使用自定义路径；根目录 `/` 不再自动跳转至后台），在验证器 App 中手动输入 `ADMIN_OTP_SECRET` 生成 6 位 OTP 即可进入后台绑定 **Passkey** 并查看 OTP 二维码。若不慎遗忘自定义安全入口，可通过服务启动日志（`docker compose logs app`）查看当前生效地址。

> 如需更新镜像版本，执行 `docker compose pull && docker compose up -d` 即可。

## Stripe 配置

### 1. API 密钥

打开 [Stripe Dashboard > Developers > API keys](https://dashboard.stripe.com/apikeys)：

- **Publishable key (`pk_test_...` / `pk_live_...`)**：直接复制填入。
- **API 密钥**：推荐点击 **Create restricted key** 创建最小权限受限密钥 (`rk_...`)，勾选以下 4 项即可（也兼容直接填完整 `sk_...`）：
  - `Checkout Sessions` : **Write**
  - `PaymentIntents` : **Read**
  - `Payment Method Configurations` : **Read**
  - `Charges` : **Write**
  - `Balance` : **Read**（可选）

### 2. Webhook

打开 [Stripe Dashboard > Developers > Webhooks](https://dashboard.stripe.com/webhooks) → **Add destination / Add endpoint**：

- **Endpoint URL**：`https://你的域名/api/webhooks/stripe`
- **选择以下 5 个事件**：
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `checkout.session.async_payment_failed`
  - `checkout.session.expired`
  - `charge.refunded`
- 创建后复制 **Signing secret (`whsec_...`)** 填入后台的 “Webhook 签名密钥”。

### 3. 支付方式与动态货币（按需）

- **支付方式**：在 [Stripe Dashboard > Settings > Payments > Payment methods](https://dashboard.stripe.com/settings/payment_methods) 启用你需要的渠道（如银行卡、Alipay、WeChat Pay 等）；网关自动使用 Stripe 默认配置，也可以在后台 “支付方式与通道” 点击 **从 Stripe 拉取** 指定某个 `pmc_...` 或屏蔽特定方式。
- **动态货币**：在 Stripe 后台开启 **Adaptive Pricing** 后，再在网关后台 “货币与动态货币” 打开对应开关即可。

## 环境变量

| 变量 | 说明 | 必填 |
| --- | --- | --- |
| `ADMIN_OTP_SECRET` | 管理员 TOTP Base32 密钥 | 是 |
| `PUBLIC_URL` | 公开访问地址 | 生产必填 |
| `ADMIN_PATH` | 管理员后台初始安全入口（默认 `/admin`） | 否 |
| `ROOT_PAGE_MODE` | 根目录 `/` 访问模式：`landing` / `redirect` / `not_found` | 否 |
| `ROOT_REDIRECT_URL` | 根目录跳转目标地址（`ROOT_PAGE_MODE=redirect` 时必填） | 否 |
| `TRUSTED_PROXY_IPS` | 可信反向代理 IP/CIDR 列表（逗号分隔，支持 `loopback`/`private`）。**经 Nginx/Caddy/Cloudflare 等反代部署时务必配置，否则限流与审计会统计为同一代理 IP** | 否 |
| `DATABASE_URL` | PostgreSQL 连接字符串 | 二选一 |
| `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` / `DB_SSL` | PostgreSQL 分参数连接配置 | 二选一 |
| `APP_ENCRYPTION_KEY` | 数据库加密密钥（推荐 32 字节随机 hex） | 推荐必填 |
| `APP_ENCRYPTION_KEY_PREVIOUS` | 密钥轮换时保留的旧密钥（逗号分隔），配合 `reencrypt` 脚本迁移历史密文 | 否 |
| `RP_ID` / `RP_ORIGIN` | Passkey 域名与 Origin | 否 |

## 安全与运维说明

- **密钥轮换**：修改 `APP_ENCRYPTION_KEY` 时，将旧密钥加入 `APP_ENCRYPTION_KEY_PREVIOUS`，执行 `pnpm --filter @stripe-to-epay/server reencrypt:dist`（或容器内 `node dist/scripts/reencrypt.js`）重加密历史密文后即可移除旧密钥。
- **商户回调域名白名单**：可在管理后台「商户」配置 `allowedDomains` 限制 `notify_url` / `return_url` 域名；系统同时默认拦截内网、回环及云元数据地址以防 SSRF。
- **V1 查单/退款接口**：`/api.php` 仅接受 `POST` 请求并在请求体中传递商户 `key`，禁止在 URL 查询串中传密钥。

## 开发

```sh
pnpm install
pnpm dev
```

检查与测试：

```sh
pnpm check
pnpm test
pnpm build
```