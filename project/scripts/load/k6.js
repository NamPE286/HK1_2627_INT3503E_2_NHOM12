// ⑤ PERFORMANCE — k6. Chạy: scripts/load/run-k6.sh [smoke|load|stress|spike|soak] [số user cho load]
import http from "k6/http";
import { check, sleep } from "k6";

const BASE = __ENV.BASE || "http://127.0.0.1:8090";
const VUS = Number(__ENV.VUS || 50); // số user của bài "load"

// Mỗi loại trả lời một câu hỏi khác nhau (slide B8, tr. 24)
const STAGES = {
    smoke: [{ duration: "20s", target: 10 }], // script và API có chạy không?
    load: [{ duration: "10s", target: VUS }, { duration: "40s", target: VUS }, { duration: "5s", target: 0 }], // tải dự kiến có ổn?
    stress: [{ duration: "20s", target: 200 }, { duration: "20s", target: 400 }, { duration: "20s", target: 800 }], // khi nào thì vỡ?
    spike: [{ duration: "5s", target: 10 }, { duration: "3s", target: 400 }, { duration: "15s", target: 400 }, { duration: "3s", target: 10 }, { duration: "10s", target: 10 }], // tải đột biến có hồi phục?
    soak: [{ duration: "1m", target: 30 }, { duration: "28m", target: 30 }, { duration: "1m", target: 0 }], // có rò rỉ theo thời gian?
};

export const options = {
    stages: STAGES[__ENV.TYPE || "load"],
    summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
    thresholds: { // SLO: vượt ngưỡng thì k6 trả exit code khác 0
        "http_req_duration{name:list}": ["p(95)<300"],
        "http_req_duration{name:read}": ["p(95)<300"],
        "http_req_duration{name:update}": ["p(95)<500"],
        http_req_failed: ["rate<0.01"],
    },
};

const json = (headers = {}, name = "setup") => ({ headers: { "Content-Type": "application/json", ...headers }, tags: { name } });
const CONTENT = "Điều 1. Quy định chung\n1. Cơ quan, tổ chức, cá nhân thực hiện đúng quy định.\n".repeat(500); // ~64 KB

let me; // trạng thái riêng của từng user ảo

// Bước đầu của mỗi user ảo: đăng ký → đăng nhập → tạo workspace → tạo 5 văn bản
function signIn() {
    const user = { email: `k6-${__VU}-${Date.now()}@test.vn`, password: "Password123!" };
    http.post(`${BASE}/api/v1/auth/register`, JSON.stringify({ ...user, full_name: "k6" }), json());
    const login = http.post(`${BASE}/api/v1/auth/login`, JSON.stringify(user), json());
    if (login.status !== 200) return null;
    const auth = { Authorization: `Bearer ${login.json("access_token")}` };
    const ws = http.post(`${BASE}/api/v1/workspaces`, JSON.stringify({ name: "k6" }), json(auth));
    const h = { ...auth, "X-Workspace-Id": ws.json("id") };
    const ids = [1, 2, 3, 4, 5].map((i) =>
        http.post(`${BASE}/api/v1/documents`, JSON.stringify({ title: `VB ${i}`, kind: "DRAFT", content: CONTENT }), json(h)).json("id"));
    return { h, ids };
}

// 70% xem danh sách, 20% mở văn bản, 10% lưu
export default function () {
    me = me || signIn();
    if (!me) return sleep(1);
    const doc = `${BASE}/api/v1/documents/${me.ids[Math.floor(Math.random() * 5)]}`;
    const dice = Math.random();
    if (dice < 0.7) {
        const r = http.get(`${BASE}/api/v1/documents`, json(me.h, "list"));
        check(r, { "danh sách đủ 5 văn bản": (r) => r.status === 200 && r.json("items").length === 5 });
    } else if (dice < 0.9) {
        const r = http.get(doc, json(me.h, "read"));
        check(r, { "mở được nội dung": (r) => r.status === 200 && r.json("content").length > 0 });
    } else {
        const r = http.put(doc, JSON.stringify({ content: `${CONTENT}${Date.now()}` }), json(me.h, "update"));
        check(r, { "lưu thành phiên bản mới": (r) => r.status === 200 && r.json("version") > 1 });
    }
    sleep(Math.random() + 0.5); // người thật có thời gian nghĩ 0,5–1,5 s
}
