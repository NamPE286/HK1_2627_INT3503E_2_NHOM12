-- =============================================================================
-- LexImpact — PostgreSQL 16 Database Schema (Version 0 + Version 1)
-- Scope (Persistent Domain Data Only):
--   v0: Persistent Identity ("user", minimal credential "account"),
--       System RBAC (user_roles), Immutable Audit Logs (audit_logs)
--   v1: Public Legal Repository (profiles [top-level standalone scope],
--       external_sources, legal_documents, document_artifacts)
--
-- Ephemeral Auth & Cache State (NOT stored in PostgreSQL):
--   Sessions, Bearer tokens, Verification/OTP tokens, Rate-Limit counters,
--   and Idempotency-Keys (24h TTL) are stored in Redis via Better Auth
--   `secondaryStorage` (with automatic In-Memory RAM fallback when REDIS_URL
--   is not configured).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Extensions & Utility Functions
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Wrapper IMMUTABLE cho unaccent để dùng được trong generated tsvector và expression index (NFR-011).
CREATE OR REPLACE FUNCTION public.immutable_unaccent(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
STRICT
AS $$
  SELECT public.unaccent('public.unaccent', input);
$$;

-- Tự động cập nhật cột updated_at khi bản ghi thay đổi.
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Bảo vệ nhật ký kiểm toán khỏi sửa/xóa trái phép (SRS §9.13, BR-020).
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % operation is not permitted', TG_OP
    USING ERRCODE = '42501';
END;
$$;

-- Bảo vệ tính bất biến của Artifact gốc (BP-01, BR-004): không cho sửa/xóa thông tin nhận diện nhị phân sau khi lưu.
CREATE OR REPLACE FUNCTION public.prevent_original_artifact_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.artifact_type LIKE 'ORIGINAL_%' THEN
    RAISE EXCEPTION 'Original document artifacts are immutable and cannot be deleted directly'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.artifact_type LIKE 'ORIGINAL_%' THEN
    IF NEW.document_id IS DISTINCT FROM OLD.document_id
       OR NEW.artifact_type IS DISTINCT FROM OLD.artifact_type
       OR NEW.storage_uri IS DISTINCT FROM OLD.storage_uri
       OR NEW.checksum_sha256 IS DISTINCT FROM OLD.checksum_sha256
       OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type THEN
      RAISE EXCEPTION 'Immutable fields of original document artifacts cannot be modified'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- =============================================================================
-- 2. VERSION 0 — PERSISTENT IDENTITY, RBAC & IMMUTABLE AUDIT LOGS
--    (Không có bảng session / verification / rate_limit / idempotency_keys)
-- =============================================================================

-- 2.1. Bảng "user" (Danh tính tài khoản bền vững — tham chiếu bởi audit, documents, workspaces)
CREATE TABLE "user" (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  email          text        NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
  email_verified boolean     NOT NULL DEFAULT false,
  image          text,
  user_status    text        NOT NULL DEFAULT 'ACTIVE'
                             CHECK (user_status IN ('ACTIVE', 'SUSPENDED')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE "user" IS 'Danh tính tài khoản bền vững (tách biệt hoàn toàn với phiên đăng nhập nằm trên Redis/RAM).';

CREATE TRIGGER trg_user_set_updated_at
  BEFORE UPDATE ON "user"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2.2. Bảng account (Tối giản — chỉ lưu bền vững password hash Argon2id cho Better Auth emailAndPassword;
--      không lưu session/token ngắn hạn. Có thể lược bỏ nếu hệ thống chuyển sang External IdP/OAuth hoàn toàn.)
CREATE TABLE account (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  account_id  text        NOT NULL,
  provider_id text        NOT NULL,
  password    text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_provider_account_uq UNIQUE (provider_id, account_id)
);

CREATE INDEX account_user_id_idx ON account (user_id);

CREATE TRIGGER trg_account_set_updated_at
  BEFORE UPDATE ON account
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE account IS 'Lưu bền vững thông tin xác thực mật khẩu (Argon2id hash) cho Better Auth; không lưu session hay access/refresh token tạm thời.';

-- 2.3. Bảng user_roles (Phân quyền RBAC cấp hệ thống, hỗ trợ nhiều vai trò trên một tài khoản)
CREATE TABLE user_roles (
  user_id     uuid        NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  role        text        NOT NULL CHECK (role IN ('PUBLIC_READER', 'LEGAL_PROFESSIONAL', 'CURATOR', 'ADMIN')),
  assigned_by uuid        REFERENCES "user"(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE INDEX user_roles_role_idx ON user_roles (role);

COMMENT ON TABLE user_roles IS 'Ánh xạ vai trò RBAC hệ thống (sẵn sàng vai trò CURATOR & LEGAL_PROFESSIONAL cho v2/v4).';

-- 2.4. Bảng audit_logs (Append-only, cấm UPDATE/DELETE ở tầng DB)
CREATE TABLE audit_logs (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id     uuid        REFERENCES "user"(id) ON DELETE SET NULL,
  action       text        NOT NULL CHECK (char_length(btrim(action)) BETWEEN 1 AND 100),
  target_type  text        NOT NULL CHECK (char_length(btrim(target_type)) BETWEEN 1 AND 64),
  target_id    uuid,
  result       text        NOT NULL CHECK (result IN ('SUCCESS', 'FAILURE', 'DENIED')),
  before_state jsonb,
  after_state  jsonb,
  ip_address   inet,
  user_agent   text,
  request_id   text        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_logs_created_at_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_actor_created_idx ON audit_logs (actor_id, created_at DESC);
CREATE INDEX audit_logs_target_idx ON audit_logs (target_type, target_id, created_at DESC);
CREATE INDEX audit_logs_action_idx ON audit_logs (action, created_at DESC);

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

COMMENT ON TABLE audit_logs IS 'Nhật ký kiểm toán bất biến (BR-020, NFR-016); bảo vệ bởi trigger cấm UPDATE/DELETE.';

-- =============================================================================
-- 3. VERSION 1 — PUBLIC LEGAL REPOSITORY (PROFILES, DOCUMENTS & ARTIFACTS)
-- =============================================================================

-- 3.1. Bảng profiles (Phạm vi quản lý lớn nhất & độc lập, tương tự Collection / singleton container cấp hệ thống)
CREATE TABLE profiles (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 180),
  slug         text        NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 100),
  description  text,
  profile_type text        NOT NULL CHECK (profile_type IN ('NATIONAL_LAW', 'LEGAL_DOMAIN', 'ORGANIZATION_POLICY')),
  visibility   text        NOT NULL DEFAULT 'PRIVATE' CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
  status       text        NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_by   uuid        REFERENCES "user"(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);

CREATE UNIQUE INDEX profiles_slug_uq
  ON profiles (slug)
  WHERE deleted_at IS NULL;

CREATE INDEX profiles_visibility_status_idx
  ON profiles (visibility, status)
  WHERE deleted_at IS NULL;

CREATE TRIGGER trg_profiles_set_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE profiles IS 'Phạm vi tập hợp văn bản lớn nhất và độc lập (tương tự Collection cấp hệ thống); không phải văn bản pháp luật (BR-007).';

-- 3.2. Bảng external_sources (Nguồn dữ liệu bên ngoài được phép khai thác)
CREATE TABLE external_sources (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name   text        NOT NULL CHECK (char_length(btrim(source_name)) BETWEEN 1 AND 200),
  source_url    text        NOT NULL CHECK (char_length(btrim(source_url)) BETWEEN 1 AND 500),
  source_type   text        NOT NULL CHECK (source_type IN (
                              'OFFICIAL_PORTAL',
                              'GOVERNMENT_GAZETTE',
                              'ORGANIZATION_REPOSITORY',
                              'THIRD_PARTY_LICENSED',
                              'MANUAL_UPLOAD'
                            )),
  license_terms text,
  usage_scope   text,
  is_active     boolean     NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX external_sources_type_active_idx ON external_sources (source_type, is_active);

CREATE TRIGGER trg_external_sources_set_updated_at
  BEFORE UPDATE ON external_sources
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE external_sources IS 'Danh mục nguồn khai thác hợp pháp phục vụ truy xuất nguồn gốc và tuân thủ bản quyền (SRS §15.7).';

-- 3.3. Bảng legal_documents (Văn bản pháp luật độc lập trong Public Legal Repository)
CREATE TABLE legal_documents (
  id                           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id                   uuid        NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  document_number              text        NOT NULL CHECK (char_length(btrim(document_number)) BETWEEN 1 AND 100),
  document_type                text        NOT NULL CHECK (document_type IN (
                                             'HIEN_PHAP', 'LUAT', 'BO_LUAT', 'PHAP_LENH',
                                             'NGHI_QUYET', 'NGHI_DINH', 'QUYET_DINH', 'THONG_TU',
                                             'ADMINISTRATIVE_ACT', 'INTERNAL_POLICY', 'OTHER'
                                           )),
  title                        text        NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 1000),
  issuer                       text        NOT NULL CHECK (char_length(btrim(issuer)) BETWEEN 1 AND 200),
  signing_date                 date,
  promulgation_date            date,
  publication_date             date,
  official_source_url          text,
  document_authenticity_status text        NOT NULL DEFAULT 'OFFICIAL_NOT_VERIFIED'
                                           CHECK (document_authenticity_status IN (
                                             'OFFICIAL_VERIFIED',
                                             'OFFICIAL_NOT_VERIFIED',
                                             'USER_UPLOADED',
                                             'USER_GENERATED',
                                             'AI_GENERATED',
                                             'SYSTEM_CONSOLIDATED'
                                           )),
  data_status                  text        NOT NULL DEFAULT 'IMPORTED'
                                           CHECK (data_status IN (
                                             'IMPORTED',
                                             'PENDING_VERIFICATION',
                                             'VERIFIED',
                                             'PUBLISHED',
                                             'ARCHIVED'
                                           )),
  version                      integer     NOT NULL DEFAULT 1 CHECK (version >= 1),
  search_text                  text,
  search_vector                tsvector    GENERATED ALWAYS AS (
                                             setweight(to_tsvector('simple', public.immutable_unaccent(coalesce(document_number, ''))), 'A') ||
                                             setweight(to_tsvector('simple', public.immutable_unaccent(coalesce(title, ''))), 'A') ||
                                             setweight(to_tsvector('simple', public.immutable_unaccent(coalesce(issuer, ''))), 'B') ||
                                             setweight(to_tsvector('simple', public.immutable_unaccent(coalesce(search_text, ''))), 'C')
                                           ) STORED,
  created_by                   uuid        REFERENCES "user"(id) ON DELETE SET NULL,
  updated_by                   uuid        REFERENCES "user"(id) ON DELETE SET NULL,
  published_at                 timestamptz,
  created_at                   timestamptz NOT NULL DEFAULT now(),
  updated_at                   timestamptz NOT NULL DEFAULT now(),
  deleted_at                   timestamptz
);

-- SRS §9.2: Không dùng riêng document_number làm khóa duy nhất; xét theo ngữ cảnh Profile, loại, cơ quan và ngày ban hành.
CREATE UNIQUE INDEX legal_documents_natural_key_uq
  ON legal_documents (
    profile_id,
    document_type,
    lower(btrim(document_number)),
    lower(btrim(issuer)),
    coalesce(promulgation_date, DATE '0001-01-01')
  )
  WHERE deleted_at IS NULL;

-- Chỉ mục lọc & sắp xếp phổ biến (03-collections.md §03.5)
CREATE INDEX legal_documents_profile_status_prom_idx
  ON legal_documents (profile_id, data_status, promulgation_date DESC, id ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX legal_documents_status_type_prom_idx
  ON legal_documents (data_status, document_type, promulgation_date DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX legal_documents_number_lower_idx
  ON legal_documents (lower(document_number))
  WHERE deleted_at IS NULL;

-- Chỉ mục tìm kiếm tiếng Việt có dấu / không dấu (NFR-011, NFR-012)
CREATE INDEX legal_documents_search_vector_gin_idx
  ON legal_documents USING GIN (search_vector)
  WHERE deleted_at IS NULL;

CREATE INDEX legal_documents_title_trgm_gin_idx
  ON legal_documents USING GIN (lower(public.immutable_unaccent(title)) gin_trgm_ops)
  WHERE deleted_at IS NULL;

CREATE TRIGGER trg_legal_documents_set_updated_at
  BEFORE UPDATE ON legal_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE legal_documents IS 'Văn bản pháp luật độc lập (SRS §9.2); tách data_status khỏi hiệu lực pháp lý (BR-005).';

-- 3.4. Bảng document_artifacts (Tệp nguồn bất biến HTML/PDF/DOCX & sẵn sàng cho bản trích xuất v2)
CREATE TABLE document_artifacts (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id       uuid        NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
  source_id         uuid        REFERENCES external_sources(id) ON DELETE SET NULL,
  artifact_type     text        NOT NULL CHECK (artifact_type IN (
                                  'ORIGINAL_HTML',
                                  'ORIGINAL_PDF',
                                  'ORIGINAL_DOCX',
                                  'STRUCTURED_JSON',
                                  'TEXT_EXTRACT',
                                  'CONSOLIDATED_VIEW'
                                )),
  original_filename text        NOT NULL CHECK (char_length(btrim(original_filename)) BETWEEN 1 AND 255),
  mime_type         text        NOT NULL,
  size_bytes        bigint      NOT NULL CHECK (size_bytes > 0),
  storage_uri       text        NOT NULL UNIQUE,
  checksum_sha256   char(64)    NOT NULL CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  parser_version    text,
  verified          boolean     NOT NULL DEFAULT false,
  retrieved_at      timestamptz,
  uploaded_by       uuid        REFERENCES "user"(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Chống upload trùng nội dung cùng loại cho cùng một văn bản (BR-004)
CREATE UNIQUE INDEX document_artifacts_doc_type_sha_uq
  ON document_artifacts (document_id, artifact_type, checksum_sha256);

CREATE INDEX document_artifacts_document_created_idx
  ON document_artifacts (document_id, created_at DESC, id DESC);

CREATE INDEX document_artifacts_source_idx
  ON document_artifacts (source_id);

CREATE TRIGGER trg_document_artifacts_immutable
  BEFORE UPDATE OR DELETE ON document_artifacts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_original_artifact_mutation();

COMMENT ON TABLE document_artifacts IS 'Các dạng biểu diễn tệp của LegalDocument; bản ORIGINAL_* bất biến ở tầng DB (BP-01, BR-003, BR-004).';

COMMIT;
