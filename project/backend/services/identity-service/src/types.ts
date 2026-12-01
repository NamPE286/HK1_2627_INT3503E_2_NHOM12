export interface Env {
    ACCESS_TOKEN_TTL_SECONDS?: string;
    REFRESH_TOKEN_TTL_SECONDS?: string;
    IDENTITY_DB: D1Database;
    IDENTITY_KV: KVNamespace;
    WORKSPACE_EVENTS_QUEUE?: Queue<unknown>;
}

export interface JwtClaims {
    sub: string;
    email: string;
    role: string;
    iss: string;
    iat: number;
    exp: number;
}

export interface AppVars {
    requestId: string;
    claims?: JwtClaims;
}

export interface UserRow {
    id: string;
    email: string;
    password_hash: string;
    password_salt: string;
    full_name: string;
    role: string;
    created_at: string;
}

export interface RefreshTokenRow {
    id: string;
    user_id: string;
    family_id: string;
    token_hash: string;
    expires_at: string;
    revoked: number;
}

export interface WorkspaceRow {
    id: string;
    name: string;
    owner_id: string;
    status: string;
    created_at: string;
    member_role?: string;
}
