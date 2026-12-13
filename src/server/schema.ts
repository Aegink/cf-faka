/**
 * 数据库结构。每个版本是一组语句，启动时自动按顺序执行（D1 与 SQLite 通用）
 * 金额统一以「分」为单位的整数存储；时间统一为毫秒时间戳
 */
export const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      cover TEXT NOT NULL DEFAULT '',
      price INTEGER NOT NULL DEFAULT 0,
      original_price INTEGER NOT NULL DEFAULT 0,
      delivery_type TEXT NOT NULL DEFAULT 'auto',
      manual_stock INTEGER NOT NULL DEFAULT 0,
      min_qty INTEGER NOT NULL DEFAULT 1,
      max_qty INTEGER NOT NULL DEFAULT 0,
      buy_prompt TEXT NOT NULL DEFAULT '',
      wholesale TEXT NOT NULL DEFAULT '',
      input_label TEXT NOT NULL DEFAULT '',
      sales INTEGER NOT NULL DEFAULT 0,
      sort INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id)`,
    `CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      status INTEGER NOT NULL DEFAULT 0,
      is_loop INTEGER NOT NULL DEFAULT 0,
      order_id INTEGER,
      created_at INTEGER NOT NULL,
      sold_at INTEGER
    )`,
    `CREATE INDEX IF NOT EXISTS idx_cards_product_status ON cards(product_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_cards_order ON cards(order_id)`,
    `CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT NOT NULL UNIQUE,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      discount INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL,
      coupon_id INTEGER,
      coupon_code TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      query_password TEXT NOT NULL DEFAULT '',
      buyer_input TEXT NOT NULL DEFAULT '',
      channel_id INTEGER,
      channel_name TEXT NOT NULL DEFAULT '',
      trade_no TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      delivery TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      paid_at INTEGER,
      expires_at INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE INDEX IF NOT EXISTS idx_orders_contact ON orders(contact)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, expires_at)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at)`,
    `CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL DEFAULT 'fixed',
      value INTEGER NOT NULL DEFAULT 0,
      product_ids TEXT NOT NULL DEFAULT '',
      remaining INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      expires_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS payment_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      driver TEXT NOT NULL,
      config TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`,
  ],
  // v2：供货（下游客户通过 API 用预存余额采购）
  [
    `CREATE TABLE IF NOT EXISTS supply_clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      contact TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      balance INTEGER NOT NULL DEFAULT 0,
      discount INTEGER NOT NULL DEFAULT 100,
      all_products INTEGER NOT NULL DEFAULT 0,
      ip_whitelist TEXT NOT NULL DEFAULT '',
      api_key_hash TEXT NOT NULL UNIQUE,
      api_key_hint TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_used_at INTEGER,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS supply_products (
      client_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      price INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (client_id, product_id)
    )`,
    `CREATE TABLE IF NOT EXISTS supply_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      order_no TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_supply_ledger_client ON supply_ledger(client_id, id)`,
    `ALTER TABLE orders ADD COLUMN supply_client_id INTEGER`,
    `ALTER TABLE orders ADD COLUMN supply_ref TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_supply_ref ON orders(supply_client_id, supply_ref) WHERE supply_ref IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_orders_supply_client ON orders(supply_client_id, id)`,
  ],
  // v3：推送管理（Telegram / Bark / 邮件）
  [
    `CREATE TABLE IF NOT EXISTS notify_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      config TEXT NOT NULL DEFAULT '{}',
      events TEXT NOT NULL DEFAULT '[]',
      product_ids TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS notify_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id INTEGER NOT NULL,
      event TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      ok INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_notify_logs_id ON notify_logs(id)`,
  ],
  // v4：商品规格（单选/多选）+ 货源管理（上游对接，一个目标可绑定多个货源并按优先级切换）
  [
    `CREATE TABLE IF NOT EXISTS upstream_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_url TEXT NOT NULL,
      credentials TEXT NOT NULL DEFAULT '{}',
      markup_type TEXT NOT NULL DEFAULT 'percent',
      markup_value INTEGER NOT NULL DEFAULT 20,
      enabled INTEGER NOT NULL DEFAULT 1,
      balance TEXT NOT NULL DEFAULT '',
      last_sync_at INTEGER,
      last_error TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`,
    // 规格：single = 单选规格（price 为该规格的完整单价），multi = 多选附加项（price 为加价）
    `CREATE TABLE IF NOT EXISTS product_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'single',
      name TEXT NOT NULL,
      price INTEGER NOT NULL DEFAULT 0,
      delivery_type TEXT NOT NULL DEFAULT 'auto',
      manual_stock INTEGER NOT NULL DEFAULT 0,
      sort INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_product_options_product ON product_options(product_id)`,
    // 货源绑定：option_id = 0 表示绑定商品本身
    `CREATE TABLE IF NOT EXISTS upstream_bindings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      option_id INTEGER NOT NULL DEFAULT 0,
      source_id INTEGER NOT NULL,
      ref TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      meta TEXT NOT NULL DEFAULT '{}',
      cost INTEGER NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 0,
      auto_price INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      available INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_upstream_bindings_target ON upstream_bindings(product_id, option_id)`,
    `CREATE INDEX IF NOT EXISTS idx_upstream_bindings_source ON upstream_bindings(source_id)`,
    `ALTER TABLE cards ADD COLUMN option_id INTEGER NOT NULL DEFAULT 0`,
    `CREATE INDEX IF NOT EXISTS idx_cards_option ON cards(product_id, option_id, status)`,
    `ALTER TABLE orders ADD COLUMN options TEXT NOT NULL DEFAULT ''`,
    // 订单的履约部分：主商品/规格 + 每个附加项，各自独立发货
    `CREATE TABLE IF NOT EXISTS order_parts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      option_id INTEGER NOT NULL DEFAULT 0,
      delivery_type TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      content TEXT NOT NULL DEFAULT '',
      binding_id INTEGER,
      remote TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      tried TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL DEFAULT 0,
      cost INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_order_parts_order ON order_parts(order_id)`,
    `CREATE INDEX IF NOT EXISTS idx_order_parts_pending ON order_parts(status, delivery_type, next_at)`,
  ],
  // v5：防爆破（订单查询 / 后台登录 / 优惠码的失败计数与锁定）
  [
    `CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      window_start INTEGER NOT NULL,
      locked_until INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start)`,
  ],
  // v6：链上收款（USDT / TRX）。金额尾数混淆：同一地址同一币种下，待支付的金额互不相同，靠金额识别订单
  [
    `CREATE TABLE IF NOT EXISTS chain_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT NOT NULL,
      channel_id INTEGER NOT NULL,
      network TEXT NOT NULL,
      currency TEXT NOT NULL,
      address TEXT NOT NULL,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      tx_id TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      paid_at INTEGER
    )`,
    // amount 为链上最小单位（USDT-TRC20 与 TRX 都是 6 位小数）
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_chain_payments_amount ON chain_payments(network, currency, address, amount) WHERE status='pending'`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_chain_payments_tx ON chain_payments(network, tx_id) WHERE tx_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_chain_payments_order ON chain_payments(order_no)`,
    `CREATE INDEX IF NOT EXISTS idx_chain_payments_watch ON chain_payments(channel_id, status, expires_at)`,
    // 监听节流：每个通道记录上次查询时间，避免频繁请求 TronGrid
    `CREATE TABLE IF NOT EXISTS chain_watch (
      channel_id INTEGER PRIMARY KEY,
      checked_at INTEGER NOT NULL DEFAULT 0
    )`,
  ],
];
