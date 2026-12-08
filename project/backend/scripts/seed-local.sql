-- Idempotent local D1 demo seed for lexide-backend-db.
-- Demo credentials (Workspace: Vụ Pháp chế — Demo):
--   Owner : demo@lexide.vn   / Password123!
--   Editor: editor@lexide.vn / Password123!
--   Viewer: viewer@lexide.vn / Password123! (read-only; write & ai-review -> 403)

INSERT OR IGNORE INTO users (
    id, email, password_hash, password_salt, full_name, role, created_at
) VALUES
(
    '11111111-1111-4111-8111-111111111111',
    'demo@lexide.vn',
    '10f3d453f41aa09fce305c77a2ea69be5a7e449d7d3e8997a6e0209018cee2bb',
    '0123456789abcdef0123456789abcdef',
    'Demo User',
    'DRAFTER',
    '2026-04-01T00:00:00.000Z'
),
(
    '22222222-2222-4222-8222-222222222222',
    'editor@lexide.vn',
    '05dc7f672b4c35d83831aebf11f9c446f1f6a2942a923d6140b0baef4c5b192f',
    'fedcba9876543210fedcba9876543210',
    'Trần Văn Biên Tập',
    'DRAFTER',
    '2026-04-01T00:00:00.000Z'
),
(
    '66666666-6666-4666-8666-666666666666',
    'viewer@lexide.vn',
    'b2c5094830affd810f2dee2c6e0385153b2c7ae72af1d653f468edd706f415eb',
    'abcdef0123456789abcdef0123456789',
    'Nguyễn Thị Tra Cứu',
    'VIEWER',
    '2026-04-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO workspaces (
    id, owner_user_id, name, description, status, created_at
) VALUES (
    '33333333-3333-4333-8333-333333333333',
    '11111111-1111-4111-8111-111111111111',
    'Vụ Pháp chế — Demo',
    'Workspace mẫu phục vụ chạy thử và demo cục bộ trên Wrangler D1',
    'ACTIVE',
    '2026-04-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO workspace_members (
    workspace_id, user_id, member_role, created_at
) VALUES
(
    '33333333-3333-4333-8333-333333333333',
    '11111111-1111-4111-8111-111111111111',
    'OWNER',
    '2026-04-01T00:00:00.000Z'
),
(
    '33333333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222',
    'EDITOR',
    '2026-04-01T00:00:00.000Z'
),
(
    '33333333-3333-4333-8333-333333333333',
    '66666666-6666-4666-8666-666666666666',
    'VIEWER',
    '2026-04-01T00:00:00.000Z'
);

-- Sample documents (per SRS §1.2):
--   1. Short public excerpt from Luật 23/2008/QH12 citing official source (vbpl.vn).
--   2. Explicitly labeled mock/demo draft (MOCK-DEMO-001) — no fabricated official document number.
INSERT OR IGNORE INTO documents (
    id, workspace_id, title, kind, doc_number, doc_type, issuing_body,
    version, content, content_hash,
    article_count, clause_count, point_count, outline_json,
    deleted_at, created_at, updated_at
) VALUES
(
    '44444444-4444-4444-8444-444444444444',
    '33333333-3333-4333-8333-333333333333',
    'Luật Giao thông đường bộ số 23/2008/QH12 (Trích đoạn — Nguồn: vbpl.vn)',
    'CORPUS',
    '23/2008/QH12',
    'LUAT',
    'Quốc hội (Nguồn: vbpl.vn)',
    1,
    '[Nguồn: CSDL Quốc gia về VBPL — https://vbpl.vn (Trích đoạn ngắn phục vụ học tập)]
Chương I. NHỮNG QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Luật này quy định về quy tắc giao thông đường bộ; kết cấu hạ tầng giao thông đường bộ; phương tiện và người tham gia giao thông đường bộ; vận tải đường bộ và quản lý nhà nước về giao thông đường bộ.

Điều 2. Đối tượng áp dụng
1. Luật này áp dụng đối với tổ chức, cá nhân liên quan đến giao thông đường bộ trên lãnh thổ nước Cộng hòa xã hội chủ nghĩa Việt Nam.

Điều 4. Nguyên tắc hoạt động giao thông đường bộ
1. Hoạt động giao thông đường bộ phải bảo đảm thông suốt, trật tự, an toàn, hiệu quả; góp phần phát triển kinh tế - xã hội, bảo đảm quốc phòng, an ninh và bảo vệ môi trường.
2. Phát triển giao thông đường bộ theo quy hoạch, từng bước hiện đại và đồng bộ; gắn kết phương thức vận tải đường bộ với các phương thức vận tải khác.',
    'ebc7c94fe8a0534607e718cbb8765ddb35c847f8e4b96c5eb6448491230635fb',
    3,
    4,
    0,
    '[{"kind":"CHAPTER","number":"I","title":"NHỮNG QUY ĐỊNH CHUNG","start_line":2,"end_line":12,"children":[{"kind":"ARTICLE","number":"1","title":"Phạm vi điều chỉnh","start_line":4,"end_line":6,"children":[{"kind":"CLAUSE","number":"1","title":"Luật này quy định về quy tắc giao thông đường bộ; kết cấu hạ tầng giao thông đường bộ; phương tiện và người tham gia giao thông đường bộ; vận tải đường bộ và quản lý nhà nước về giao thông đường bộ.","start_line":5,"end_line":6,"children":[]}]},{"kind":"ARTICLE","number":"2","title":"Đối tượng áp dụng","start_line":7,"end_line":9,"children":[{"kind":"CLAUSE","number":"1","title":"Luật này áp dụng đối với tổ chức, cá nhân liên quan đến giao thông đường bộ trên lãnh thổ nước Cộng hòa xã hội chủ nghĩa Việt Nam.","start_line":8,"end_line":9,"children":[]}]},{"kind":"ARTICLE","number":"4","title":"Nguyên tắc hoạt động giao thông đường bộ","start_line":10,"end_line":12,"children":[{"kind":"CLAUSE","number":"1","title":"Hoạt động giao thông đường bộ phải bảo đảm thông suốt, trật tự, an toàn, hiệu quả; góp phần phát triển kinh tế - xã hội, bảo đảm quốc phòng, an ninh và bảo vệ môi trường.","start_line":11,"end_line":11,"children":[]},{"kind":"CLAUSE","number":"2","title":"Phát triển giao thông đường bộ theo quy hoạch, từng bước hiện đại và đồng bộ; gắn kết phương thức vận tải đường bộ với các phương thức vận tải khác.","start_line":12,"end_line":12,"children":[]}]}]}]',
    NULL,
    '2026-04-01T00:00:00.000Z',
    '2026-04-01T00:00:00.000Z'
),
(
    '55555555-5555-4555-8555-555555555555',
    '33333333-3333-4333-8333-333333333333',
    '[MOCK DEMO] Dự thảo Nghị định xử phạt giao thông (Dữ liệu giả)',
    'DRAFT',
    'MOCK-DEMO-001',
    'NGHI_DINH',
    'Dữ liệu giả phục vụ demo (Mock)',
    1,
    '[DỮ LIỆU GIẢ PHỤC VỤ DEMO HỌC TẬP — KHÔNG PHẢI VĂN BẢN QUY PHẠM PHÁP LUẬT THẬT]
Chương I. QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Dự thảo mẫu này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.
2. Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.

Điều 2. Đối tượng áp dụng
1. Cá nhân, tổ chức có hành vi vi phạm hành chính.
a) Cá nhân đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật;
b) Tổ chức thành lập hợp pháp theo quy định của pháp luật.
2. Người có thẩm quyền xử phạt theo quy định của pháp luật.',
    'a2f75e5c4b2762b9c08622e04b906342798fa9e8eaf3e843c7f3b8a5e243c9d3',
    2,
    4,
    2,
    '[{"kind":"CHAPTER","number":"I","title":"QUY ĐỊNH CHUNG","start_line":2,"end_line":12,"children":[{"kind":"ARTICLE","number":"1","title":"Phạm vi điều chỉnh","start_line":4,"end_line":7,"children":[{"kind":"CLAUSE","number":"1","title":"Dự thảo mẫu này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.","start_line":5,"end_line":5,"children":[]},{"kind":"CLAUSE","number":"2","title":"Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.","start_line":6,"end_line":7,"children":[]}]},{"kind":"ARTICLE","number":"2","title":"Đối tượng áp dụng","start_line":8,"end_line":12,"children":[{"kind":"CLAUSE","number":"1","title":"Cá nhân, tổ chức có hành vi vi phạm hành chính.","start_line":9,"end_line":11,"children":[{"kind":"POINT","number":"a","title":"Cá nhân đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật;","start_line":10,"end_line":10,"children":[]},{"kind":"POINT","number":"b","title":"Tổ chức thành lập hợp pháp theo quy định của pháp luật.","start_line":11,"end_line":11,"children":[]}]},{"kind":"CLAUSE","number":"2","title":"Người có thẩm quyền xử phạt theo quy định của pháp luật.","start_line":12,"end_line":12,"children":[]}]}]}]',
    NULL,
    '2026-04-01T00:00:00.000Z',
    '2026-04-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO document_versions (
    document_id, version, content, content_hash,
    article_count, clause_count, point_count, outline_json,
    change_note, created_at
) VALUES
(
    '44444444-4444-4444-8444-444444444444',
    1,
    '[Nguồn: CSDL Quốc gia về VBPL — https://vbpl.vn (Trích đoạn ngắn phục vụ học tập)]
Chương I. NHỮNG QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Luật này quy định về quy tắc giao thông đường bộ; kết cấu hạ tầng giao thông đường bộ; phương tiện và người tham gia giao thông đường bộ; vận tải đường bộ và quản lý nhà nước về giao thông đường bộ.

Điều 2. Đối tượng áp dụng
1. Luật này áp dụng đối với tổ chức, cá nhân liên quan đến giao thông đường bộ trên lãnh thổ nước Cộng hòa xã hội chủ nghĩa Việt Nam.

Điều 4. Nguyên tắc hoạt động giao thông đường bộ
1. Hoạt động giao thông đường bộ phải bảo đảm thông suốt, trật tự, an toàn, hiệu quả; góp phần phát triển kinh tế - xã hội, bảo đảm quốc phòng, an ninh và bảo vệ môi trường.
2. Phát triển giao thông đường bộ theo quy hoạch, từng bước hiện đại và đồng bộ; gắn kết phương thức vận tải đường bộ với các phương thức vận tải khác.',
    'ebc7c94fe8a0534607e718cbb8765ddb35c847f8e4b96c5eb6448491230635fb',
    3,
    4,
    0,
    '[{"kind":"CHAPTER","number":"I","title":"NHỮNG QUY ĐỊNH CHUNG","start_line":2,"end_line":12,"children":[{"kind":"ARTICLE","number":"1","title":"Phạm vi điều chỉnh","start_line":4,"end_line":6,"children":[{"kind":"CLAUSE","number":"1","title":"Luật này quy định về quy tắc giao thông đường bộ; kết cấu hạ tầng giao thông đường bộ; phương tiện và người tham gia giao thông đường bộ; vận tải đường bộ và quản lý nhà nước về giao thông đường bộ.","start_line":5,"end_line":6,"children":[]}]},{"kind":"ARTICLE","number":"2","title":"Đối tượng áp dụng","start_line":7,"end_line":9,"children":[{"kind":"CLAUSE","number":"1","title":"Luật này áp dụng đối với tổ chức, cá nhân liên quan đến giao thông đường bộ trên lãnh thổ nước Cộng hòa xã hội chủ nghĩa Việt Nam.","start_line":8,"end_line":9,"children":[]}]},{"kind":"ARTICLE","number":"4","title":"Nguyên tắc hoạt động giao thông đường bộ","start_line":10,"end_line":12,"children":[{"kind":"CLAUSE","number":"1","title":"Hoạt động giao thông đường bộ phải bảo đảm thông suốt, trật tự, an toàn, hiệu quả; góp phần phát triển kinh tế - xã hội, bảo đảm quốc phòng, an ninh và bảo vệ môi trường.","start_line":11,"end_line":11,"children":[]},{"kind":"CLAUSE","number":"2","title":"Phát triển giao thông đường bộ theo quy hoạch, từng bước hiện đại và đồng bộ; gắn kết phương thức vận tải đường bộ với các phương thức vận tải khác.","start_line":12,"end_line":12,"children":[]}]}]}]',
    'Initial local seed (excerpt from vbpl.vn)',
    '2026-04-01T00:00:00.000Z'
),
(
    '55555555-5555-4555-8555-555555555555',
    1,
    '[DỮ LIỆU GIẢ PHỤC VỤ DEMO HỌC TẬP — KHÔNG PHẢI VĂN BẢN QUY PHẠM PHÁP LUẬT THẬT]
Chương I. QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Dự thảo mẫu này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.
2. Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.

Điều 2. Đối tượng áp dụng
1. Cá nhân, tổ chức có hành vi vi phạm hành chính.
a) Cá nhân đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật;
b) Tổ chức thành lập hợp pháp theo quy định của pháp luật.
2. Người có thẩm quyền xử phạt theo quy định của pháp luật.',
    'a2f75e5c4b2762b9c08622e04b906342798fa9e8eaf3e843c7f3b8a5e243c9d3',
    2,
    4,
    2,
    '[{"kind":"CHAPTER","number":"I","title":"QUY ĐỊNH CHUNG","start_line":2,"end_line":12,"children":[{"kind":"ARTICLE","number":"1","title":"Phạm vi điều chỉnh","start_line":4,"end_line":7,"children":[{"kind":"CLAUSE","number":"1","title":"Dự thảo mẫu này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.","start_line":5,"end_line":5,"children":[]},{"kind":"CLAUSE","number":"2","title":"Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.","start_line":6,"end_line":7,"children":[]}]},{"kind":"ARTICLE","number":"2","title":"Đối tượng áp dụng","start_line":8,"end_line":12,"children":[{"kind":"CLAUSE","number":"1","title":"Cá nhân, tổ chức có hành vi vi phạm hành chính.","start_line":9,"end_line":11,"children":[{"kind":"POINT","number":"a","title":"Cá nhân đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật;","start_line":10,"end_line":10,"children":[]},{"kind":"POINT","number":"b","title":"Tổ chức thành lập hợp pháp theo quy định của pháp luật.","start_line":11,"end_line":11,"children":[]}]},{"kind":"CLAUSE","number":"2","title":"Người có thẩm quyền xử phạt theo quy định của pháp luật.","start_line":12,"end_line":12,"children":[]}]}]}]',
    'Initial local seed (mock demo data)',
    '2026-04-01T00:00:00.000Z'
);
