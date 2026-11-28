/** Append-only. Never edit an entry once it has shipped; add a new one. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id text PRIMARY KEY,
    sub text NOT NULL UNIQUE,
    username text NOT NULL,
    email text,
    name text,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_login_at timestamptz
  );

  CREATE TABLE sessions (
    token_hash text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf text NOT NULL,
    expires_at timestamptz NOT NULL
  );

  CREATE TABLE api_tokens (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL,
    token_hash text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz
  );

  CREATE TABLE oauth_clients (
    client_id text PRIMARY KEY,
    info jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE oauth_requests (
    id text PRIMARY KEY,
    client_id text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    params jsonb NOT NULL,
    expires_at timestamptz NOT NULL
  );

  CREATE TABLE oauth_codes (
    code_hash text PRIMARY KEY,
    client_id text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_challenge text NOT NULL,
    redirect_uri text NOT NULL,
    scopes text NOT NULL,
    resource text,
    expires_at timestamptz NOT NULL
  );

  CREATE TABLE oauth_tokens (
    token_hash text PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
    client_id text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scopes text NOT NULL,
    resource text,
    expires_at timestamptz NOT NULL
  );
  CREATE INDEX oauth_tokens_expiry ON oauth_tokens (expires_at);

  CREATE TABLE assets (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('image', 'bundle')),
    status text NOT NULL CHECK (status IN ('pending', 'ready')),
    filename text NOT NULL,
    content_type text,
    size integer,
    sha256 text,
    width integer,
    height integer,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz
  );
  CREATE INDEX assets_user ON assets (user_id, created_at DESC);

  CREATE TABLE passes (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL,
    spec jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX passes_user ON passes (user_id, updated_at DESC);

  CREATE TABLE mints (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pass_id text REFERENCES passes(id) ON DELETE SET NULL,
    source text NOT NULL CHECK (source IN ('spec', 'stamp')),
    serial text NOT NULL,
    description text NOT NULL,
    size integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX mints_user ON mints (user_id, created_at DESC);
  CREATE INDEX mints_pass ON mints (pass_id, created_at DESC);
  `,
];
