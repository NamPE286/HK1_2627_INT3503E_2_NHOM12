import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../types";

const GUIDE = "https://github.com/NamPE286/HK1_2627_INT3503E_2_NHOM12/blob/main/project/docs/LIFECYCLE-PLAN.md";
const DEPRECATED_AT = Date.parse("2027-01-01T00:00:00Z") / 1000;
const SUNSET_AT = new Date("2027-06-30T00:00:00Z").toUTCString(); // +180 ngày

/** Báo cho client còn dùng v1 biết ngày ngừng và chỗ chuyển sang (RFC 9745, RFC 8594). v1 vẫn chạy bình thường. */
export const deprecatedByV2 = createMiddleware<AppEnv>(async (c, next) => {
    await next();
    c.header("Deprecation", `@${DEPRECATED_AT}`);
    c.header("Sunset", SUNSET_AT);
    c.header("Link", `<${GUIDE}>; rel="deprecation"`);
});
