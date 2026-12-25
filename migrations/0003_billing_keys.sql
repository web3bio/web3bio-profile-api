CREATE TABLE wallet_keys (
  id TEXT PRIMARY KEY NOT NULL,
  wallet TEXT NOT NULL CHECK (length(wallet) = 42 AND wallet GLOB '0x[0-9a-f]*'),
  key_hash TEXT NOT NULL UNIQUE CHECK (length(key_hash) = 64 AND key_hash NOT GLOB '*[^0-9a-f]*'),
  key_hint TEXT NOT NULL CHECK (length(trim(key_hint)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 64),
  role INTEGER NOT NULL DEFAULT 6,
  plan_id TEXT NOT NULL DEFAULT 'plus',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rotated')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX wallet_keys_wallet_idx
  ON wallet_keys (wallet, status, created_at DESC);

CREATE TABLE billing_payments (
  order_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(order_id)) > 0),
  chain_id INTEGER NOT NULL,
  tx_hash TEXT NOT NULL CHECK (length(tx_hash) = 66 AND tx_hash GLOB '0x[0-9a-f]*'),
  log_index INTEGER NOT NULL CHECK (log_index >= 0),
  wallet TEXT NOT NULL CHECK (length(wallet) = 42 AND wallet GLOB '0x[0-9a-f]*'),
  key_id TEXT NOT NULL,
  key_hash TEXT NOT NULL CHECK (length(key_hash) = 64 AND key_hash NOT GLOB '*[^0-9a-f]*'),
  action TEXT NOT NULL CHECK (action IN ('create', 'topup')),
  plan_id TEXT NOT NULL,
  amount_raw TEXT NOT NULL,
  credits INTEGER NOT NULL CHECK (credits > 0),
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX billing_payments_wallet_idx
  ON billing_payments (wallet, created_at DESC);

CREATE INDEX billing_payments_tx_idx
  ON billing_payments (tx_hash);

CREATE TABLE auth_nonces (
  nonce TEXT PRIMARY KEY NOT NULL CHECK (length(trim(nonce)) > 0),
  wallet TEXT NOT NULL CHECK (length(wallet) = 42 AND wallet GLOB '0x[0-9a-f]*'),
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE INDEX auth_nonces_expiry_idx
  ON auth_nonces (expires_at);
