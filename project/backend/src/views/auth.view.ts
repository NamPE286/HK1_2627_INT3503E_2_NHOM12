import type { Context } from "hono";
import type { UserPublicRow } from "../models/user.model";
import type { AppEnv } from "../types";
import { renderJson } from "./common.view";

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
    return renderJson(c, formatUserProfile(user), status, location);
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
    return renderJson(c, {
        access_token: payload.accessToken,
        refresh_token: payload.refreshToken,
        token_type: "Bearer" as const,
        expires_in: payload.expiresIn,
        user: formatUserProfile(payload.user),
    });
}
