-- Idempotent local D1 demo seed for lexide-backend-db.
-- Demo credentials:
--   Owner : demo@lexide.vn   / Password123!
--   Editor: editor@lexide.vn / Password123!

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
);

INSERT OR IGNORE INTO documents (
    id, workspace_id, title, kind, doc_number, doc_type, issuing_body,
    version, content, content_hash,
    article_count, clause_count, point_count, outline_json,
    deleted_at, created_at, updated_at
) VALUES
(
    '44444444-4444-4444-8444-444444444444',
    '33333333-3333-4333-8333-333333333333',
    'Luật Giao thông đường bộ (Mẫu)',
    'CORPUS',
    '23/2008/QH12',
    'LUAT',
    'Quốc hội',
    1,
    'Chương I. NHỮNG QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Luật này quy định về quy tắc giao thông đường bộ, kết cấu hạ tầng giao thông đường bộ và phương tiện tham gia giao thông.
2. Áp dụng đối với tổ chức, cá nhân liên quan đến giao thông đường bộ trên lãnh thổ nước Cộng hòa xã hội chủ nghĩa Việt Nam.

Điều 2. Nguyên tắc hoạt động giao thông đường bộ
1. Bảo đảm giao thông đường bộ thông suốt, trật tự, an toàn, hiệu quả.
a) Tuân thủ pháp luật về giao thông đường bộ;
b) Bảo vệ tính mạng, sức khỏe và tài sản của người tham gia giao thông.',
    '8fa2b52268b7d538b94dfa4572bb085298214dfd54bcfd1252c52757bdcd97ae',
    2,
    3,
    2,
    '[{"kind":"CHAPTER","number":"I","title":"NHỮNG QUY ĐỊNH CHUNG","start_line":1,"end_line":10,"children":[{"kind":"ARTICLE","number":"1","title":"Phạm vi điều chỉnh","start_line":3,"end_line":6,"children":[{"kind":"CLAUSE","number":"1","title":"Luật này quy định về quy tắc giao thông đường bộ, kết cấu hạ tầng giao thông đường bộ và phương tiện tham gia giao thông.","start_line":4,"end_line":4,"children":[]},{"kind":"CLAUSE","number":"2","title":"Áp dụng đối với tổ chức, cá nhân liên quan đến giao thông đường bộ trên lãnh thổ nước Cộng hòa xã hội chủ nghĩa Việt Nam.","start_line":5,"end_line":6,"children":[]}]},{"kind":"ARTICLE","number":"2","title":"Nguyên tắc hoạt động giao thông đường bộ","start_line":7,"end_line":10,"children":[{"kind":"CLAUSE","number":"1","title":"Bảo đảm giao thông đường bộ thông suốt, trật tự, an toàn, hiệu quả.","start_line":8,"end_line":10,"children":[{"kind":"POINT","number":"a","title":"Tuân thủ pháp luật về giao thông đường bộ;","start_line":9,"end_line":9,"children":[]},{"kind":"POINT","number":"b","title":"Bảo vệ tính mạng, sức khỏe và tài sản của người tham gia giao thông.","start_line":10,"end_line":10,"children":[]}]}]}]}]',
    NULL,
    '2026-04-01T00:00:00.000Z',
    '2026-04-01T00:00:00.000Z'
),
(
    '55555555-5555-4555-8555-555555555555',
    '33333333-3333-4333-8333-333333333333',
    'Dự thảo Nghị định xử phạt giao thông',
    'DRAFT',
    '01/2026/DT-ND',
    'NGHI_DINH',
    'Chính phủ',
    1,
    'Chương I. QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Nghị định này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.
2. Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.

Điều 2. Đối tượng áp dụng
1. Cá nhân, tổ chức có hành vi vi phạm hành chính.
a) Cá nhân đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật;
b) Tổ chức thành lập hợp pháp theo quy định của pháp luật.
2. Người có thẩm quyền xử phạt theo quy định của pháp luật.',
    '7498c6e49a30aa998a99c1e4fce09476d11ee54abad07df6ec6876266ec3464f',
    2,
    4,
    2,
    '[{"kind":"CHAPTER","number":"I","title":"QUY ĐỊNH CHUNG","start_line":1,"end_line":11,"children":[{"kind":"ARTICLE","number":"1","title":"Phạm vi điều chỉnh","start_line":3,"end_line":6,"children":[{"kind":"CLAUSE","number":"1","title":"Nghị định này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.","start_line":4,"end_line":4,"children":[]},{"kind":"CLAUSE","number":"2","title":"Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.","start_line":5,"end_line":6,"children":[]}]},{"kind":"ARTICLE","number":"2","title":"Đối tượng áp dụng","start_line":7,"end_line":11,"children":[{"kind":"CLAUSE","number":"1","title":"Cá nhân, tổ chức có hành vi vi phạm hành chính.","start_line":8,"end_line":10,"children":[{"kind":"POINT","number":"a","title":"Cá nhân đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật;","start_line":9,"end_line":9,"children":[]},{"kind":"POINT","number":"b","title":"Tổ chức thành lập hợp pháp theo quy định của pháp luật.","start_line":10,"end_line":10,"children":[]}]},{"kind":"CLAUSE","number":"2","title":"Người có thẩm quyền xử phạt theo quy định của pháp luật.","start_line":11,"end_line":11,"children":[]}]}]}]',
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
    'Chương I. NHỮNG QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Luật này quy định về quy tắc giao thông đường bộ, kết cấu hạ tầng giao thông đường bộ và phương tiện tham gia giao thông.
2. Áp dụng đối với tổ chức, cá nhân liên quan đến giao thông đường bộ trên lãnh thổ nước Cộng hòa xã hội chủ nghĩa Việt Nam.

Điều 2. Nguyên tắc hoạt động giao thông đường bộ
1. Bảo đảm giao thông đường bộ thông suốt, trật tự, an toàn, hiệu quả.
a) Tuân thủ pháp luật về giao thông đường bộ;
b) Bảo vệ tính mạng, sức khỏe và tài sản của người tham gia giao thông.',
    '8fa2b52268b7d538b94dfa4572bb085298214dfd54bcfd1252c52757bdcd97ae',
    2,
    3,
    2,
    '[{"kind":"CHAPTER","number":"I","title":"NHỮNG QUY ĐỊNH CHUNG","start_line":1,"end_line":10,"children":[{"kind":"ARTICLE","number":"1","title":"Phạm vi điều chỉnh","start_line":3,"end_line":6,"children":[{"kind":"CLAUSE","number":"1","title":"Luật này quy định về quy tắc giao thông đường bộ, kết cấu hạ tầng giao thông đường bộ và phương tiện tham gia giao thông.","start_line":4,"end_line":4,"children":[]},{"kind":"CLAUSE","number":"2","title":"Áp dụng đối với tổ chức, cá nhân liên quan đến giao thông đường bộ trên lãnh thổ nước Cộng hòa xã hội chủ nghĩa Việt Nam.","start_line":5,"end_line":6,"children":[]}]},{"kind":"ARTICLE","number":"2","title":"Nguyên tắc hoạt động giao thông đường bộ","start_line":7,"end_line":10,"children":[{"kind":"CLAUSE","number":"1","title":"Bảo đảm giao thông đường bộ thông suốt, trật tự, an toàn, hiệu quả.","start_line":8,"end_line":10,"children":[{"kind":"POINT","number":"a","title":"Tuân thủ pháp luật về giao thông đường bộ;","start_line":9,"end_line":9,"children":[]},{"kind":"POINT","number":"b","title":"Bảo vệ tính mạng, sức khỏe và tài sản của người tham gia giao thông.","start_line":10,"end_line":10,"children":[]}]}]}]}]',
    'Initial local seed',
    '2026-04-01T00:00:00.000Z'
),
(
    '55555555-5555-4555-8555-555555555555',
    1,
    'Chương I. QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Nghị định này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.
2. Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.

Điều 2. Đối tượng áp dụng
1. Cá nhân, tổ chức có hành vi vi phạm hành chính.
a) Cá nhân đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật;
b) Tổ chức thành lập hợp pháp theo quy định của pháp luật.
2. Người có thẩm quyền xử phạt theo quy định của pháp luật.',
    '7498c6e49a30aa998a99c1e4fce09476d11ee54abad07df6ec6876266ec3464f',
    2,
    4,
    2,
    '[{"kind":"CHAPTER","number":"I","title":"QUY ĐỊNH CHUNG","start_line":1,"end_line":11,"children":[{"kind":"ARTICLE","number":"1","title":"Phạm vi điều chỉnh","start_line":3,"end_line":6,"children":[{"kind":"CLAUSE","number":"1","title":"Nghị định này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.","start_line":4,"end_line":4,"children":[]},{"kind":"CLAUSE","number":"2","title":"Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.","start_line":5,"end_line":6,"children":[]}]},{"kind":"ARTICLE","number":"2","title":"Đối tượng áp dụng","start_line":7,"end_line":11,"children":[{"kind":"CLAUSE","number":"1","title":"Cá nhân, tổ chức có hành vi vi phạm hành chính.","start_line":8,"end_line":10,"children":[{"kind":"POINT","number":"a","title":"Cá nhân đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật;","start_line":9,"end_line":9,"children":[]},{"kind":"POINT","number":"b","title":"Tổ chức thành lập hợp pháp theo quy định của pháp luật.","start_line":10,"end_line":10,"children":[]}]},{"kind":"CLAUSE","number":"2","title":"Người có thẩm quyền xử phạt theo quy định của pháp luật.","start_line":11,"end_line":11,"children":[]}]}]}]',
    'Initial local seed',
    '2026-04-01T00:00:00.000Z'
);
