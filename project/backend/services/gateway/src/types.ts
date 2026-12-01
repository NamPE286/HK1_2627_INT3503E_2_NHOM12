export interface Env {
    ALLOWED_ORIGIN?: string;
    FRONTEND_URL?: string;
    GATEWAY_KV: KVNamespace;
    IDENTITY: Fetcher;
    LIBRARY: Fetcher;
    RATE_LIMITER?: RateLimit;
}

export interface VerifiedJwtClaims {
    sub: string;
    email: string;
    role: string;
    exp: number;
}

export interface GatewayVariables {
    requestId: string;
    claims?: VerifiedJwtClaims;
    workspaceRole?: string;
}

export type GatewayEnv = {
    Bindings: Env;
    Variables: GatewayVariables;
};
