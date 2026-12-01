import type { Context } from "hono";
import type { UserPublicRow } from "../models/user.model";
import type { AppEnv } from "../types";

export function formatUserProfile(user: UserPublicRow) {
    return {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        created_at: user.created_at,
    };
}

export function renderUserProfile(
    c: Context<AppEnv>,
    user: UserPublicRow,
    status: 200 | 201,
    location?: string,
): Response {
    const headers = location ? { location } : undefined;
    return c.json(formatUserProfile(user), status, headers);
}

export function renderTokenPair(
    c: Context<AppEnv>,
    payload: {
        accessToken: string;
        refreshToken: string;
        expiresIn: number;
        user: UserPublicRow;
    },
): Response {
    return c.json(
        {
            access_token: payload.accessToken,
            refresh_token: payload.refreshToken,
            token_type: "Bearer" as const,
            expires_in: payload.expiresIn,
            user: formatUserProfile(payload.user),
        },
        200,
    );
}
