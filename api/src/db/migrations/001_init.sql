CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY, -- sha256 of the cookie, so a database leak does not leak logins
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX ON sessions (user_id);

-- A document is the thing the user thinks of ("Travel policy"). Versions are uploads of it.
CREATE TABLE documents (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);
CREATE INDEX ON documents (user_id);

CREATE TABLE document_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  user_id     uuid NOT NULL,
  version_no  int  NOT NULL,
  filename    text NOT NULL,
  mime        text NOT NULL,
  size_bytes  int  NOT NULL,
  sha256      bytea NOT NULL,
  status      text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
  error       text,
  page_count  int,
  warnings    jsonb NOT NULL DEFAULT '[]',
  sketch      int[],  -- MinHash of the text, to spot "this looks like a newer copy of X"
  similar_to  uuid REFERENCES documents ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_no),
  UNIQUE (id, user_id),
  -- Composite keys make it impossible to attach a row to another user's document.
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE
);
CREATE INDEX ON document_versions (user_id);

-- The original file sits in Postgres so that one DELETE removes everything in one transaction.
CREATE TABLE document_files (
  version_id uuid PRIMARY KEY,
  user_id    uuid NOT NULL,
  data       bytea NOT NULL,
  FOREIGN KEY (version_id, user_id) REFERENCES document_versions (id, user_id) ON DELETE CASCADE
);

CREATE TABLE chunks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id      uuid NOT NULL,
  user_id         uuid NOT NULL,
  ord             int  NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('text', 'table')),
  heading         text NOT NULL DEFAULT '',
  context         text NOT NULL DEFAULT '', -- table caption and header row
  content         text NOT NULL,
  pages           jsonb NOT NULL DEFAULT '[]', -- [{offset, page}] so a quote maps to its exact page
  embedding       vector(1536) NOT NULL,
  embedding_model text NOT NULL,
  tsv             tsvector GENERATED ALWAYS AS (
                    to_tsvector('english', heading || ' ' || context || ' ' || content)) STORED,
  UNIQUE (version_id, ord),
  FOREIGN KEY (version_id, user_id) REFERENCES document_versions (id, user_id) ON DELETE CASCADE
);
-- No approximate vector index on purpose: every search is limited to one user, and scanning
-- that user's chunks exactly is fast and never misses a match. See README.
CREATE INDEX ON chunks (user_id);
CREATE INDEX ON chunks USING gin (tsv);

CREATE TABLE conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  title      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);
CREATE INDEX ON conversations (user_id);

CREATE TABLE messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq             bigint GENERATED ALWAYS AS IDENTITY,
  conversation_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  body            jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id),
  FOREIGN KEY (conversation_id, user_id) REFERENCES conversations (id, user_id) ON DELETE CASCADE
);
CREATE INDEX ON messages (conversation_id, seq);

-- Which documents an answer drew on, so deleting one can erase what was taken from it.
CREATE TABLE message_documents (
  message_id  uuid NOT NULL,
  user_id     uuid NOT NULL,
  document_id uuid NOT NULL,
  version_id  uuid NOT NULL,
  PRIMARY KEY (message_id, version_id),
  FOREIGN KEY (message_id, user_id) REFERENCES messages (id, user_id) ON DELETE CASCADE
);
CREATE INDEX ON message_documents (document_id);

-- Queue for processing uploads. Holds ids only, no document content.
CREATE TABLE jobs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL,
  version_id uuid NOT NULL UNIQUE REFERENCES document_versions ON DELETE CASCADE,
  attempts   int NOT NULL DEFAULT 0,
  run_after  timestamptz NOT NULL DEFAULT now()
);

-- Row-level security: a query that forgets its WHERE clause returns nothing instead of
-- someone else's documents. The app role does not own these tables, so it cannot opt out.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['documents', 'document_versions', 'document_files', 'chunks',
                           'conversations', 'messages', 'message_documents']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY own_rows ON %I
      USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
      WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
