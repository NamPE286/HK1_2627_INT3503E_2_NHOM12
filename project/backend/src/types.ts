export type DocumentKind = "CORPUS" | "DRAFT";

export type OutlineNodeKind = "CHAPTER" | "ARTICLE" | "CLAUSE" | "POINT";

export interface OutlineNode {
    kind: OutlineNodeKind;
    number: string;
    title: string;
    start_line: number;
    end_line: number;
    children: OutlineNode[];
}

export interface OutlineCounts {
    chapters: number;
    articles: number;
    clauses: number;
    points: number;
}

export interface Env {
    DB: D1Database;
    KV: KVNamespace;
    RATE_LIMITER?: RateLimit;
    ALLOWED_ORIGIN?: string;
    FRONTEND_URL?: string;
    ACCESS_TOKEN_TTL_SECONDS?: string;
    REFRESH_TOKEN_TTL_SECONDS?: string;
    AI_API_URL?: string;
    AI_API_KEY?: string;
    AI_MODEL?: string;
}

export interface VerifiedJwtClaims {
    sub: string;
    email: string;
    role: string;
    iss: string;
    iat: number;
    exp: number;
}

export interface AppVars {
    requestId: string;
    claims?: VerifiedJwtClaims;
    workspaceId?: string;
    workspaceRole?: string;
}

export interface AppEnv {
    Bindings: Env;
    Variables: AppVars;
}
