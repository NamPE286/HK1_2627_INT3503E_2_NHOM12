# LEXIMPACT – SYSTEM SPECIFICATION REQUIREMENTS (SRS)

**Phiên bản:** 1.1  
**Ngày:** 29/11/2026  
**Trạng thái:** Draft – cần xác nhận nghiệp vụ và thẩm định pháp lý trước khi triển khai chính thức  
**Phạm vi:** Nền tảng quản lý, tra cứu và soạn thảo tài liệu pháp luật

---

## Mục lục

1. [Giới thiệu](#1-giới-thiệu)
2. [Tổng quan hệ thống](#2-tổng-quan-hệ-thống)
3. [Người dùng và môi trường tương tác](#3-người-dùng-và-môi-trường-tương-tác)
4. [Biểu đồ người dùng – chức năng](#4-biểu-đồ-người-dùng--chức-năng)
5. [Use Case Diagram](#5-use-case-diagram)
6. [Danh mục Use Case](#6-danh-mục-use-case)
7. [Yêu cầu chức năng](#7-yêu-cầu-chức-năng)
8. [Mô hình dữ liệu và ERD](#8-mô-hình-dữ-liệu-và-erd)
9. [Định nghĩa thực thể](#9-định-nghĩa-thực-thể)
10. [Danh mục quan hệ pháp lý](#10-danh-mục-quan-hệ-pháp-lý)
11. [Business Rules và ràng buộc dữ liệu](#11-business-rules-và-ràng-buộc-dữ-liệu)
12. [User Stories và Acceptance Criteria](#12-user-stories-và-acceptance-criteria)
13. [Scenarios](#13-scenarios)
14. [Yêu cầu phi chức năng](#14-yêu-cầu-phi-chức-năng)
15. [Ràng buộc pháp lý, quyền riêng tư và bảo mật](#15-ràng-buộc-pháp-lý-quyền-riêng-tư-và-bảo-mật)
16. [Phân chia phiên bản triển khai](#16-phân-chia-phiên-bản-triển-khai)
17. [Tiêu chí nghiệm thu tổng thể](#17-tiêu-chí-nghiệm-thu-tổng-thể)
18. [Giả định và vấn đề cần xác nhận](#18-giả-định-và-vấn-đề-cần-xác-nhận)
19. [Tài liệu tham chiếu](#19-tài-liệu-tham-chiếu)

---

## 1. Giới thiệu

### 1.1. Mục đích tài liệu

Tài liệu này xác định yêu cầu nghiệp vụ, yêu cầu chức năng, yêu cầu phi chức năng, vai trò người dùng, mô hình dữ liệu và các ràng buộc của LexImpact. Đây là cơ sở thống nhất giữa chủ dự án, nhóm phân tích nghiệp vụ, thiết kế, phát triển, kiểm thử và người quản lý dữ liệu pháp luật.

Tài liệu mô tả **hệ thống cần làm gì**, không áp đặt một công nghệ hoặc kiến trúc triển khai duy nhất.

### 1.2. Phạm vi sản phẩm

LexImpact là nền tảng quản lý kho tài liệu pháp luật với ba năng lực chính:

1. **Tra cứu:** lưu trữ và tra cứu văn bản pháp luật từ một tập dữ liệu chung; tìm kiếm theo tiêu đề, số hiệu, nội dung và cấu trúc điều khoản.
2. **Quản lý và soạn thảo:** cung cấp Workspace, Collection và trình soạn thảo dự thảo cho người dùng chuyên môn.
3. **Theo dõi quan hệ và tác động:** quản lý mối quan hệ giữa văn bản/điều khoản, theo dõi lịch sử sửa đổi và hỗ trợ tìm các quy định có khả năng chịu ảnh hưởng.

### 1.3. Ngoài phạm vi phiên bản đầu

Các chức năng sau không thuộc phạm vi bắt buộc của MVP:

- Phát hành hoặc ban hành văn bản quy phạm pháp luật thay cho cơ quan có thẩm quyền.
- Ký số văn bản hoặc thực hiện quy trình phê duyệt pháp lý chính thức.
- Tự động đưa nội dung do AI tạo ra thành dữ liệu pháp luật đã xác minh.
- Tự động đưa ra kết luận pháp lý có tính ràng buộc.
- Hệ thống quản lý hồ sơ vụ án hoặc quản lý khách hàng (CRM) đầy đủ.

### 1.4. Thuật ngữ và viết tắt

| Thuật ngữ | Định nghĩa |
|---|---|
| Profile | Tập hợp văn bản trong một hệ thống pháp luật, lĩnh vực hoặc phạm vi quy định của tổ chức |
| Legal Document | Một văn bản pháp luật hoặc văn bản quy định được quản lý trong kho dữ liệu |
| Artifact | Tệp hoặc dạng biểu diễn của một văn bản, ví dụ HTML, PDF, JSON |
| Provision | Đơn vị cấu trúc trong văn bản như chương, điều, khoản, điểm hoặc phụ lục |
| Workspace | Không gian làm việc của một người dùng chuyên môn |
| Collection | Tập hợp tài liệu trong Workspace |
| Draft | Bản dự thảo do người dùng tạo và có thể chỉnh sửa |
| Draft Version | Một trạng thái nội dung bất biến của Draft tại một thời điểm |
| Legal Relation | Mối quan hệ được ghi nhận giữa hai văn bản hoặc hai điều khoản |
| Proposed Change | Thay đổi dự kiến trong Draft đối với một Provision mục tiêu |
| Valid Time | Khoảng thời gian một quy định hoặc quan hệ có hiệu lực trên thực tế |
| Transaction Time | Khoảng thời gian thông tin được hệ thống ghi nhận |
| Curator | Người quản lý, nhập liệu và xác minh dữ liệu pháp luật |

---

## 2. Tổng quan hệ thống

### 2.1. Mục tiêu

| Mã | Mục tiêu | Mô tả |
|---|---|---|
| OBJ-01 | Tra cứu pháp luật | Tìm kiếm văn bản, điều, khoản, điểm theo nhiều tiêu chí |
| OBJ-02 | Quản lý lịch sử pháp lý | Theo dõi sửa đổi, bổ sung, thay thế, bãi bỏ và hiệu lực theo thời gian |
| OBJ-03 | Soạn thảo dự thảo | Tạo, chỉnh sửa, lưu phiên bản, so sánh và review dự thảo |
| OBJ-04 | Phân tích tác động | Tìm văn bản/điều khoản có khả năng chịu ảnh hưởng từ một thay đổi dự kiến |
| OBJ-05 | Truy xuất nguồn gốc | Xác định nguồn, trạng thái xác minh và lịch sử xử lý của dữ liệu |

### 2.2. Các phân hệ

#### 2.2.1. Public Legal Repository

Kho tài liệu tra cứu dùng chung, có thể truy cập công khai theo chính sách của Profile.

Chức năng chính:

- Duyệt Profile và danh mục văn bản.
- Tìm kiếm theo tiêu đề, số hiệu, nội dung, cơ quan ban hành và loại văn bản.
- Tìm kiếm tới điều, khoản, điểm.
- Hiển thị nội dung HTML và cấu trúc JSON.
- Hiển thị metadata và nguồn tài liệu.
- Tra cứu hiệu lực tại một thời điểm.
- Xem lịch sử sửa đổi và quan hệ giữa các văn bản.

#### 2.2.2. Professional Workspace

Không gian làm việc riêng cho người dùng chuyên môn.

Chức năng chính:

- Tạo và quản lý Collection.
- Thêm văn bản từ Public Legal Repository theo dạng tham chiếu, không sao chép nội dung gốc.
- Tải tài liệu bổ sung chưa có trong kho chung.
- Tạo và quản lý dự thảo.
- Quản lý chuỗi Collection.
- Chia sẻ Workspace và Collection theo quyền.
- Tạo liên kết pháp lý thủ công.

#### 2.2.3. Legal Impact Analysis

Phân hệ quản lý và phân tích quan hệ pháp lý.

Chức năng chính:

- Liên kết văn bản/điều khoản nguồn với văn bản/điều khoản đích.
- Quản lý loại quan hệ, thời gian, nguồn dẫn chứng và trạng thái xác minh.
- Tìm văn bản viện dẫn một điều khoản.
- Tìm các văn bản sửa đổi, hướng dẫn hoặc có quan hệ phụ thuộc.
- Trình bày quan hệ trực tiếp và gián tiếp.
- Ở phiên bản sau, AI có thể đề xuất liên kết và danh sách cần rà soát.

### 2.3. Nguyên tắc thiết kế cốt lõi

| Mã | Nguyên tắc | Mô tả |
|---|---|---|
| BP-01 | Official Document Immutability | Văn bản chính thức đã được công khai/xác minh không được chỉnh sửa trực tiếp |
| BP-02 | Amendment as New Document | Sửa đổi, bổ sung, thay thế phải được biểu diễn bằng văn bản độc lập và quan hệ tương ứng |
| BP-03 | Temporal Validity | Hiệu lực phải được quản lý theo thời gian, có thể ở cấp văn bản hoặc điều khoản |
| BP-04 | Traceability | Mọi dữ liệu và quan hệ phải truy xuất được nguồn gốc |
| BP-05 | Workspace Isolation | Dữ liệu riêng chỉ được truy cập theo quyền |
| BP-06 | Draft Versioning | Dự thảo phải có lịch sử phiên bản không bị ghi đè |
| BP-07 | Provenance Separation | Phân biệt dữ liệu chính thức, dữ liệu do người dùng nhập và dữ liệu AI đề xuất |
| BP-08 | No Silent Consolidation | Bản tổng hợp không được thay thế hoặc làm mất dữ liệu nguồn |

### 2.4. Phân biệt các loại dữ liệu

| Loại dữ liệu | Có được chỉnh sửa nội dung? | Cơ chế lịch sử |
|---|---:|---|
| Văn bản pháp luật chính thức | Không | Văn bản sửa đổi độc lập và các sự kiện pháp lý |
| Artifact gốc (HTML/PDF) | Không | Lưu bất biến, có checksum |
| Artifact trích xuất (JSON/text) | Có thể tạo lại, không sửa bản đã lưu | Phiên bản parser và lịch sử xử lý |
| Quan hệ pháp lý | Có theo quyền | Lưu lịch sử thay đổi và xác minh |
| Tài liệu riêng | Theo quyền và loại tài liệu | Phiên bản hoặc lịch sử cập nhật |
| Dự thảo | Có | Draft Version, diff và audit log |
| Bản hợp nhất do hệ thống tạo | Không sửa trực tiếp | Có thể tái tạo từ dữ liệu nguồn và mốc thời gian |

---

## 3. Người dùng và môi trường tương tác

### 3.1. Danh sách tác nhân

| Actor ID | Tác nhân | Đặc điểm | Mục tiêu |
|---|---|---|---|
| ACT-01 | Public Reader | Người dùng phổ thông, thường không đăng nhập | Tra cứu và đọc văn bản pháp luật |
| ACT-02 | Legal Professional | Luật sư, chuyên viên pháp chế, nghiên cứu viên hoặc người làm công tác pháp luật | Tra cứu chuyên sâu, quản lý tài liệu, soạn thảo và phân tích |
| ACT-03 | Workspace Collaborator | Người được mời tham gia Workspace | Đọc, bình luận, đề xuất và review dự thảo theo quyền |
| ACT-04 | Legal Data Curator | Người quản lý dữ liệu pháp luật | Nhập, đối chiếu, xác minh và quản lý dữ liệu chính thức |
| ACT-05 | System Administrator | Quản trị viên kỹ thuật | Quản lý hệ thống, tài khoản, phân quyền và vận hành |
| ACT-06 | AI Service | Dịch vụ phân tích tự động | Trích xuất cấu trúc và đề xuất quan hệ/tác động; không tự xác minh pháp lý |

### 3.2. Motivation – Nhu cầu người dùng

**ACT-01 – Public Reader**

- Tìm quy định pháp luật theo một chủ đề thực tế.
- Tìm một điều khoản cụ thể theo số điều hoặc từ khóa.
- Kiểm tra tình trạng hiệu lực của văn bản.
- Biết điều khoản đã bị sửa đổi hoặc thay thế hay chưa.

**ACT-02 – Legal Professional**

- Nghiên cứu một quy định cùng các lần sửa đổi.
- Tạo bộ tài liệu tham chiếu cho một vấn đề pháp lý.
- Soạn thảo văn bản mới hoặc dự thảo sửa đổi văn bản hiện hành.
- Liên kết nội dung dự thảo với điều khoản gốc.
- Tìm các văn bản có thể chịu ảnh hưởng.
- Lưu phương án, lý do sửa đổi và lịch sử làm việc.

**ACT-03 – Workspace Collaborator**

- Đọc tài liệu được chia sẻ.
- Bình luận tại một đoạn hoặc điều khoản cụ thể.
- Đề xuất chỉnh sửa mà không ghi đè nội dung của tác giả.
- Review và phản hồi một phiên bản dự thảo.

**ACT-04 – Legal Data Curator**

- Đối chiếu dữ liệu với nguồn chính thức.
- Xác minh số hiệu, cơ quan ban hành, ngày tháng và nội dung.
- Kiểm tra cấu trúc điều khoản và quan hệ pháp lý.
- Xử lý dữ liệu thiếu, lỗi hoặc trùng lặp.

**ACT-05 – System Administrator**

- Quản lý tài khoản và vai trò.
- Quản lý cấu hình, phân quyền và chính sách truy cập.
- Theo dõi hoạt động, lỗi và sự cố.
- Thực hiện backup và khôi phục.

### 3.3. Môi trường tương tác

| Môi trường | Tác nhân | Mô tả |
|---|---|---|
| Public Web Interface | ACT-01, ACT-02 | Tra cứu và đọc văn bản công khai |
| Professional Interface | ACT-02 | Quản lý Workspace, Collection và dự thảo |
| Rich-text Editor | ACT-02, ACT-03 | Soạn thảo, nhận xét và đề xuất chỉnh sửa |
| Relationship Explorer | ACT-02, ACT-04 | Xem và quản lý đồ thị quan hệ pháp lý |
| Administration Interface | ACT-04, ACT-05 | Nhập liệu, xác minh và quản trị hệ thống |
| AI Processing Service | ACT-06 | Dịch vụ nền phục vụ phân tích tự động |

---

## 4. Biểu đồ người dùng – chức năng

| Chức năng | Reader | Professional | Collaborator | Curator | Admin | AI |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| Duyệt Profile công khai | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Tìm kiếm văn bản | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Xem nội dung và điều khoản | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Tra cứu hiệu lực theo ngày | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Xem lịch sử sửa đổi | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Tạo Workspace | | ✓ | | | | |
| Tạo Collection | | ✓ | Theo quyền | | | |
| Thêm tài liệu riêng | | ✓ | Theo quyền | Theo quyền | | |
| Tạo và sửa dự thảo | | ✓ | Theo quyền | | | |
| Quản lý phiên bản dự thảo | | ✓ | Theo quyền | | | |
| Bình luận và review | | ✓ | ✓ | | | |
| Tạo quan hệ thủ công | | ✓ | Theo quyền | ✓ | | |
| Xác minh quan hệ chính thức | | | | ✓ | Theo quyền | |
| Phân tích tác động | | ✓ | Theo quyền | ✓ | | Đề xuất |
| Đề xuất quan hệ tự động | | | | | | ✓ |
| Quản lý tài khoản và hệ thống | | | | | ✓ | |

---

## 5. Use Case Diagram

Sơ đồ dưới đây mô tả các tác nhân bên ngoài và các nhóm chức năng mà họ tương tác. Các use case được gom theo phân hệ để dễ đọc; chi tiết từng use case nằm tại Mục 6.

![Use case Diagram](../figures/leximpact_use_case_diagram.png)

### 5.1. Ghi chú về Use Case Diagram

- `Public Reader` không bắt buộc đăng nhập để sử dụng chức năng tra cứu công khai.
- `Legal Professional` phải đăng nhập và có Workspace để sử dụng các chức năng chuyên môn.
- `Workspace Collaborator` chỉ được truy cập tài nguyên đã được chia sẻ và theo quyền được cấp.
- `Legal Data Curator` có quyền nghiệp vụ riêng để xác minh dữ liệu, không đồng nhất với quyền quản trị kỹ thuật.
- `AI Service` là tác nhân hỗ trợ. Kết quả AI chỉ là đề xuất cho tới khi được người có thẩm quyền xác minh.

---

## 6. Danh mục Use Case

| Use Case ID | Tên | Tác nhân chính | Kết quả |
|---|---|---|---|
| UC-01 | Tra cứu văn bản | Public Reader, Professional | Danh sách văn bản phù hợp truy vấn |
| UC-02 | Xem văn bản và điều khoản | Public Reader, Professional | Hiển thị nội dung và cấu trúc văn bản |
| UC-03 | Tra cứu hiệu lực theo ngày | Public Reader, Professional | Trạng thái và căn cứ hiệu lực tại ngày chọn |
| UC-04 | Xem lịch sử sửa đổi | Public Reader, Professional | Chuỗi văn bản và sự kiện sửa đổi |
| UC-05 | Tạo Workspace | Professional | Workspace gắn với chủ sở hữu |
| UC-06 | Quản lý Collection | Professional, Collaborator | Collection và danh sách tài liệu |
| UC-07 | Quản lý chuỗi Collection | Professional | Chuỗi Collection có thứ tự |
| UC-08 | Nhập tài liệu bổ sung | Professional, Collaborator theo quyền | Tài liệu riêng trong Workspace |
| UC-09 | Tạo dự thảo | Professional | DraftDocument mới |
| UC-10 | Chỉnh sửa và lưu phiên bản | Professional, Collaborator theo quyền | DraftVersion mới |
| UC-11 | So sánh phiên bản | Professional, Collaborator theo quyền | Diff giữa hai phiên bản |
| UC-12 | Bình luận và review | Professional, Collaborator | Comment và kết quả review |
| UC-13 | Tạo quan hệ pháp lý | Professional, Curator, AI Service | LegalRelation ở trạng thái phù hợp (do AI Service tạo thì ở trạng thái Proposed) |
| UC-14 | Xác minh quan hệ | Curator | Quan hệ được xác nhận hoặc từ chối |
| UC-15 | Phân tích tác động | Professional, Curator, AI Service | Danh sách văn bản/điều khoản cần rà soát |
| UC-16 | Nhập và xác minh văn bản chính thức | Curator | LegalDocument được kiểm tra và công khai theo quyền |
| UC-17 | Quản trị hệ thống | Administrator | Cấu hình, tài khoản và nhật ký được quản lý |

### 6.1. Đặc tả Use Case mẫu

#### UC-01 – Tra cứu văn bản

- **Tác nhân:** Public Reader, Legal Professional.
- **Tiền điều kiện:** Hệ thống có dữ liệu công khai được lập chỉ mục.
- **Kích hoạt:** Người dùng nhập từ khóa hoặc bộ lọc.
- **Luồng chính:**
  1. Người dùng nhập tiêu đề, số hiệu, nội dung hoặc tên điều khoản.
  2. Hệ thống kiểm tra và chuẩn hóa truy vấn.
  3. Hệ thống tìm trong các Profile mà người dùng có quyền truy cập.
  4. Hệ thống áp dụng bộ lọc được chọn.
  5. Hệ thống hiển thị kết quả và thông tin nhận diện văn bản.
  6. Người dùng chọn một kết quả để xem chi tiết.
- **Luồng ngoại lệ:** Không có kết quả thì hiển thị thông báo và gợi ý điều chỉnh truy vấn; dữ liệu cấu trúc không có thì hiển thị Artifact nguồn phù hợp.
- **Hậu điều kiện:** Không làm thay đổi dữ liệu pháp luật.

#### UC-03 – Tra cứu hiệu lực theo ngày

- **Tác nhân:** Public Reader, Legal Professional.
- **Tiền điều kiện:** Văn bản có dữ liệu thời gian hiệu lực hoặc có cảnh báo dữ liệu chưa đầy đủ.
- **Luồng chính:**
  1. Người dùng mở văn bản.
  2. Người dùng chọn ngày cần tra cứu.
  3. Hệ thống tổng hợp các sự kiện pháp lý có liên quan đến ngày đó.
  4. Hệ thống tính trạng thái hiệu lực ở cấp văn bản và điều khoản nếu có dữ liệu.
  5. Hệ thống hiển thị kết quả cùng căn cứ và trạng thái xác minh.
- **Luồng ngoại lệ:** Nếu dữ liệu chưa đủ để kết luận, hệ thống phải hiển thị “Chưa đủ dữ liệu xác định” thay vì suy đoán.

#### UC-09 – Tạo dự thảo

- **Tác nhân:** Legal Professional.
- **Tiền điều kiện:** Người dùng đã đăng nhập và có Workspace.
- **Luồng chính:**
  1. Người dùng chọn tạo dự thảo.
  2. Người dùng nhập tiêu đề, loại dự thảo và mô tả.
  3. Người dùng có thể chọn văn bản nền.
  4. Hệ thống tạo DraftDocument và DraftVersion đầu tiên.
  5. Người dùng chỉnh sửa nội dung theo cấu trúc văn bản.
  6. Hệ thống lưu nội dung thành phiên bản mới theo chính sách lưu.
- **Hậu điều kiện:** Văn bản pháp luật nền không bị thay đổi.

#### UC-13 – Tạo quan hệ pháp lý

- **Tác nhân:** Legal Professional, Legal Data Curator.
- **Tiền điều kiện:** Người dùng có quyền tạo quan hệ.
- **Luồng chính:**
  1. Người dùng chọn văn bản nguồn và văn bản đích.
  2. Người dùng có thể chọn điều khoản nguồn và đích.
  3. Người dùng chọn loại quan hệ.
  4. Người dùng nhập căn cứ, trích dẫn và thời gian nếu xác định được.
  5. Hệ thống lưu quan hệ cùng tác giả và nguồn xác lập.
  6. Quan hệ được đặt trạng thái phù hợp, ví dụ Proposed hoặc Verified tùy quyền và quy trình.
- **Hậu điều kiện:** Quan hệ có thể truy xuất và không làm thay đổi nội dung hai văn bản.

#### UC-15 – Phân tích tác động

- **Tác nhân:** Legal Professional, Legal Data Curator.
- **Tiền điều kiện:** Có Draft/ProposedChange hoặc Provision mục tiêu và có dữ liệu quan hệ.
- **Luồng chính:**
  1. Người dùng chọn dự thảo hoặc điều khoản mục tiêu.
  2. Hệ thống lấy các quan hệ trực tiếp đã có.
  3. Hệ thống tìm văn bản viện dẫn hoặc phụ thuộc vào điều khoản mục tiêu.
  4. Hệ thống mở rộng tìm kiếm gián tiếp theo cấu hình.
  5. Hệ thống nhóm kết quả theo mức độ trực tiếp và loại quan hệ.
  6. Hệ thống hiển thị dẫn chứng và trạng thái xác minh.
  7. Người dùng xác nhận, loại bỏ hoặc đánh dấu cần rà soát.
- **Hậu điều kiện:** Kết quả phân tích được lưu để truy xuất; kết quả không tự động được coi là kết luận pháp lý.

---

## 7. Yêu cầu chức năng

### 7.1. Public Legal Repository

| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| FR-001 | Tìm kiếm văn bản theo tiêu đề | P0 |
| FR-002 | Tìm kiếm theo số hiệu văn bản | P0 |
| FR-003 | Tìm kiếm toàn văn | P0 |
| FR-004 | Tìm kiếm theo điều, khoản, điểm | P0 |
| FR-005 | Lọc theo loại văn bản, cơ quan ban hành và thời gian | P0 |
| FR-006 | Hiển thị nội dung HTML nguồn | P0 |
| FR-007 | Hiển thị cấu trúc JSON đã phân tích | P0 |
| FR-008 | Hiển thị metadata và nguồn tài liệu | P0 |
| FR-009 | Hiển thị văn bản và điều khoản liên quan | P0 |
| FR-010 | Hiển thị lịch sử sửa đổi | P0 |
| FR-011 | Tra cứu hiệu lực tại một ngày | P0 |
| FR-012 | So sánh nội dung theo hai mốc thời gian | P1 |
| FR-013 | Tìm kiếm ngược văn bản viện dẫn một điều khoản | P1 |
| FR-014 | Hiển thị đồ thị quan hệ | P2 |

### 7.2. Workspace Management

| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| FR-101 | Đăng ký/đăng nhập tài khoản chuyên môn | P1 |
| FR-102 | Tạo Workspace cho người dùng chuyên môn | P1 |
| FR-103 | Bảo đảm mỗi người dùng chuyên môn sở hữu tối đa một Workspace | P1 |
| FR-104 | Tạo, đổi tên, lưu trữ và xóa Collection theo quyền | P1 |
| FR-105 | Thêm văn bản chính thức vào Collection dưới dạng reference | P1 |
| FR-106 | Tải tài liệu bổ sung lên Collection | P1 |
| FR-107 | Tạo và sắp xếp chuỗi Collection | P1 |
| FR-108 | Mời thành viên tham gia Workspace | P1 |
| FR-109 | Quản lý vai trò và quyền thành viên | P1 |
| FR-110 | Tìm kiếm trong Workspace | P1 |

### 7.3. Draft Management

| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| FR-201 | Tạo DraftDocument | P1 |
| FR-202 | Soạn thảo theo cấu trúc văn bản pháp luật | P1 |
| FR-203 | Tự động lưu nội dung | P1 |
| FR-204 | Tạo DraftVersion theo chính sách lưu | P1 |
| FR-205 | Xem lịch sử phiên bản | P1 |
| FR-206 | So sánh hai phiên bản | P1 |
| FR-207 | Khôi phục phiên bản cũ bằng cách tạo phiên bản làm việc mới | P1 |
| FR-208 | Bình luận theo đoạn hoặc điều khoản | P1 |
| FR-209 | Đề xuất chỉnh sửa | P1 |
| FR-210 | Review và phê duyệt nội bộ | P1 |
| FR-211 | Xuất dự thảo DOCX/PDF | P1 |
| FR-212 | Quản lý nhánh dự thảo/phương án | P2 |
| FR-213 | Cộng tác chỉnh sửa đồng thời | P2 |

### 7.4. Legal Relationship and Impact Analysis

| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| FR-301 | Tạo liên kết giữa hai văn bản | P1 |
| FR-302 | Tạo liên kết giữa hai điều khoản | P1 |
| FR-303 | Chọn loại quan hệ từ danh mục chuẩn | P1 |
| FR-304 | Ghi dẫn chứng và nguồn xác lập quan hệ | P1 |
| FR-305 | Ghi thời gian hiệu lực của quan hệ | P1 |
| FR-306 | Tìm văn bản viện dẫn điều khoản mục tiêu | P1 |
| FR-307 | Tìm văn bản sửa đổi/bãi bỏ điều khoản mục tiêu | P1 |
| FR-308 | Liệt kê văn bản phụ thuộc gián tiếp | P1 |
| FR-309 | Hiển thị đồ thị quan hệ | P2 |
| FR-310 | AI đề xuất quan hệ | P2 |
| FR-311 | AI đề xuất điều khoản có thể chịu ảnh hưởng | P2 |
| FR-312 | Người dùng xác nhận hoặc từ chối đề xuất AI | P2 |

### 7.5. Data Management

| ID | Yêu cầu | Ưu tiên |
|---|---|---|
| FR-401 | Nhập văn bản từ nguồn dữ liệu được phép khai thác | P0 |
| FR-402 | Lưu Artifact nguồn gốc | P0 |
| FR-403 | Phân tích HTML thành cấu trúc JSON | P0 |
| FR-404 | Lưu checksum và thông tin nguồn | P0 |
| FR-405 | Kiểm tra tính toàn vẹn dữ liệu | P0 |
| FR-406 | Quản lý trạng thái xác minh | P0 |
| FR-407 | Ghi nhận lịch sử nhập và xử lý dữ liệu | P0 |
| FR-408 | Chạy lại parser mà không thay đổi Artifact nguồn | P1 |
| FR-409 | AI nhận diện và đề xuất quan hệ | P2 |

---

## 8. Mô hình dữ liệu và ERD

### 8.1. Nguyên tắc mô hình hóa

Hệ thống được chia thành bốn miền dữ liệu:

1. **Legal Repository:** Profile, văn bản, Artifact và Provision.
2. **Legal Relationship:** quan hệ pháp lý, nguồn dẫn chứng và khoảng thời gian.
3. **Workspace Management:** User, Workspace, Collection và quyền thành viên.
4. **Draft Management:** Draft, Version, ProposedChange, Comment và Review.

Không sử dụng một bảng Document duy nhất cho mọi loại tài liệu. Văn bản chính thức, tài liệu người dùng tải lên và dự thảo có vòng đời, quyền chỉnh sửa và yêu cầu lưu trữ khác nhau.

### 8.2. ERD – Global Legal Repository

```mermaid
erDiagram
    PROFILE ||--o{ LEGAL_DOCUMENT : contains
    LEGAL_DOCUMENT ||--o{ DOCUMENT_ARTIFACT : has
    LEGAL_DOCUMENT ||--o{ PROVISION : structures
    PROVISION o|--o{ PROVISION : parent_of
    LEGAL_DOCUMENT ||--o{ EFFECT_EVENT : has
    EFFECT_EVENT ||--o{ EFFECT_EVENT_TARGET : affects
    LEGAL_DOCUMENT ||--o{ LEGAL_RELATION : source
    LEGAL_DOCUMENT ||--o{ LEGAL_RELATION : target
    EXTERNAL_SOURCE ||--o{ DOCUMENT_ARTIFACT : provides

    PROFILE {
        uuid profile_id PK
        string name
        string slug
        string profile_type
        string visibility
        string status
    }
    LEGAL_DOCUMENT {
        uuid document_id PK
        uuid profile_id FK
        string document_number
        string document_type
        string title
        string issuer
        date signing_date
        date promulgation_date
        date publication_date
        string data_status
    }
    DOCUMENT_ARTIFACT {
        uuid artifact_id PK
        uuid document_id FK
        uuid source_id FK
        string artifact_type
        string storage_uri
        string checksum
        string parser_version
        boolean verified
    }
    PROVISION {
        uuid provision_id PK
        uuid document_id FK
        uuid parent_id FK
        string provision_type
        string ordinal
        string heading
        text content
        string path
        string source_anchor
    }
    EXTERNAL_SOURCE {
        uuid source_id PK
        string source_name
        string source_url
        string source_type
        datetime retrieved_at
    }
    EFFECT_EVENT {
        uuid event_id PK
        uuid document_id FK
        string event_type
        date event_date
        string legal_basis
    }
    EFFECT_EVENT_TARGET {
        uuid target_id PK
        uuid event_id FK
        uuid provision_id FK
        string effect_action
        date valid_from
        date valid_to
    }
    LEGAL_RELATION {
        uuid relation_id PK
        uuid source_document_id FK
        uuid target_document_id FK
        uuid source_provision_id FK
        uuid target_provision_id FK
        string relation_type
        string verification_status
        date valid_from
        date valid_to
    }
```

**Giải thích:**

- `LegalDocument` là một văn bản độc lập.
- `DocumentArtifact` lưu các dạng biểu diễn của văn bản, không phải các văn bản pháp luật khác nhau.
- `Provision` lưu cấu trúc phân cấp của văn bản.
- `EffectEvent` ghi nhận sự kiện pháp lý có thể làm thay đổi hiệu lực.
- `EffectEventTarget` chỉ rõ sự kiện tác động đến toàn văn hoặc những Provision nào.
- `LegalRelation` kết nối văn bản nguồn và đích; hai trường Provision cho phép xác định phạm vi điều khoản.

### 8.3. ERD – Workspace và Draft Management

```mermaid
erDiagram
    USER ||--o| WORKSPACE : owns
    WORKSPACE ||--o{ WORKSPACE_MEMBER : grants
    USER ||--o{ WORKSPACE_MEMBER : joins
    WORKSPACE ||--o{ COLLECTION : contains
    COLLECTION ||--o{ COLLECTION_ITEM : groups
    COLLECTION_SEQUENCE ||--o{ COLLECTION_SEQUENCE_ITEM : contains
    COLLECTION ||--o{ COLLECTION_SEQUENCE_ITEM : ordered_in
    WORKSPACE ||--o{ RESOURCE_DOCUMENT : stores
    WORKSPACE ||--o{ DRAFT_DOCUMENT : owns
    DRAFT_DOCUMENT ||--o{ DRAFT_VERSION : versions
    DRAFT_VERSION ||--o{ DRAFT_PROVISION : structures
    DRAFT_PROVISION ||--o{ PROPOSED_CHANGE : proposes
    PROPOSED_CHANGE ||--o{ PROPOSED_CHANGE_TARGET : targets
    PROVISION ||--o{ PROPOSED_CHANGE_TARGET : is_target
    DRAFT_DOCUMENT ||--o{ COMMENT : receives
    USER ||--o{ COMMENT : writes
    DRAFT_DOCUMENT ||--o{ REVIEW : receives
    USER ||--o{ REVIEW : performs

    USER {
        uuid user_id PK
        string email
        string display_name
        string user_status
        datetime created_at
    }
    WORKSPACE {
        uuid workspace_id PK
        uuid owner_user_id FK
        string name
        datetime created_at
    }
    WORKSPACE_MEMBER {
        uuid member_id PK
        uuid workspace_id FK
        uuid user_id FK
        string role
        string member_status
    }
    COLLECTION {
        uuid collection_id PK
        uuid workspace_id FK
        string name
        string collection_type
        string visibility
    }
    COLLECTION_ITEM {
        uuid item_id PK
        uuid collection_id FK
        uuid legal_document_id FK
        uuid resource_document_id FK
        uuid draft_document_id FK
    }
    COLLECTION_SEQUENCE {
        uuid sequence_id PK
        uuid workspace_id FK
        string name
    }
    COLLECTION_SEQUENCE_ITEM {
        uuid sequence_item_id PK
        uuid sequence_id FK
        uuid collection_id FK
        int position
    }
    RESOURCE_DOCUMENT {
        uuid resource_document_id PK
        uuid workspace_id FK
        string title
        string resource_type
        string storage_uri
        string checksum
        uuid uploaded_by FK
    }
    DRAFT_DOCUMENT {
        uuid draft_id PK
        uuid workspace_id FK
        uuid base_document_id FK
        string title
        string status
        uuid current_version_id FK
    }
    DRAFT_VERSION {
        uuid version_id PK
        uuid draft_id FK
        int version_number
        uuid parent_version_id FK
        string storage_uri
        string commit_message
        datetime created_at
    }
    DRAFT_PROVISION {
        uuid draft_provision_id PK
        uuid version_id FK
        uuid parent_id FK
        string provision_type
        string ordinal
        text content
    }
    PROPOSED_CHANGE {
        uuid change_id PK
        uuid draft_provision_id FK
        string operation
        text reason
        string review_status
    }
    PROPOSED_CHANGE_TARGET {
        uuid target_id PK
        uuid change_id FK
        uuid target_provision_id FK
        string target_role
    }
    COMMENT {
        uuid comment_id PK
        uuid draft_id FK
        uuid user_id FK
        string anchor_reference
        text content
        string status
    }
    REVIEW {
        uuid review_id PK
        uuid draft_id FK
        uuid user_id FK
        uuid version_id FK
        string decision
        text comment
        datetime reviewed_at
    }
```

### 8.4. Quan hệ và cardinality quan trọng

| Quan hệ | Cardinality | Quy tắc |
|---|---|---|
| Profile – LegalDocument | 1:N | Một Profile chứa nhiều văn bản (Profile là phạm vi lớn nhất, độc lập) |
| LegalDocument – Artifact | 1:N | Một văn bản có nhiều dạng biểu diễn |
| LegalDocument – Provision | 1:N | Một văn bản có nhiều đơn vị cấu trúc |
| Provision – Provision | 1:N | Một Provision có thể có nhiều Provision con |
| LegalDocument – LegalRelation | 1:N ở vai trò nguồn/đích | Một văn bản có thể tham gia nhiều quan hệ |
| User – Workspace | 1:0..1 | Một người dùng chuyên môn sở hữu tối đa một Workspace |
| Workspace – Collection | 1:N | Một Workspace có nhiều Collection |
| Collection – CollectionItem | 1:N | Một Collection có nhiều mục tài liệu |
| DraftDocument – DraftVersion | 1:N | Một Draft có nhiều phiên bản |
| DraftVersion – DraftProvision | 1:N | Một phiên bản có nhiều cấu trúc điều khoản |
| ProposedChange – ProposedChangeTarget | 1:N | Một thay đổi có thể tác động nhiều Provision đích |

### 8.5. Ràng buộc dữ liệu quan trọng

- `Workspace.owner_user_id` phải có unique constraint để bảo đảm một Workspace tối đa trên mỗi chủ sở hữu.
- `CollectionItem` phải tham chiếu đúng một loại đối tượng tài liệu theo thiết kế: LegalDocument, ResourceDocument hoặc DraftDocument; không được tham chiếu đồng thời nhiều loại.
- `CollectionSequenceItem.position` phải duy nhất trong cùng một Sequence.
- `DraftVersion.version_number` phải duy nhất trong cùng một Draft.
- `DraftVersion.parent_version_id` chỉ được tham chiếu phiên bản thuộc cùng Draft.
- `LegalRelation` phải có source và target hợp lệ; không được tạo quan hệ tự trỏ nếu loại quan hệ không cho phép.
- `ProposedChangeTarget` phải tham chiếu Provision hợp lệ thuộc văn bản nền hoặc tài liệu được phép làm mục tiêu.
- Văn bản chính thức không được cập nhật nội dung sau khi công khai; sửa sai dữ liệu metadata phải qua quy trình hiệu chỉnh có audit và không làm mất giá trị cũ.

---

## 9. Định nghĩa thực thể

### 9.1. Profile

Profile là **phạm vi quản lý lớn nhất và độc lập** (không phụ thuộc thực thể phạm vi tài phán cấp trên), đóng vai trò như một tập hợp/container truy cập tài liệu tương tự `Collection` ở cấp hệ thống (hỗ trợ mô hình singleton mặc định hoặc nhiều Profile độc lập theo lĩnh vực/tổ chức). Profile không phải là một văn bản pháp luật.

Thuộc tính chính:

- `profile_id`, `name`, `slug` (duy nhất toàn hệ thống), `description`.
- `profile_type`: ví dụ hệ thống pháp luật quốc gia, lĩnh vực pháp luật hoặc quy định tổ chức.
- `visibility`: Public hoặc Private.
- `status`: trạng thái quản lý Profile.

Nếu Profile là Private, quyền xem các văn bản trong Profile phải được kiểm tra ở tầng backend, không chỉ ẩn giao diện.

### 9.2. LegalDocument

Đại diện cho một văn bản pháp luật hoặc văn bản quy định độc lập.

Các thuộc tính chính:

| Field | Mô tả |
|---|---|
| `document_id` | Định danh nội bộ |
| `profile_id` | Profile chứa văn bản |
| `document_number` | Số hiệu văn bản |
| `document_type` | Loại văn bản |
| `title` | Tên/trích yếu |
| `issuer` | Cơ quan ban hành |
| `signing_date` | Ngày ký |
| `promulgation_date` | Ngày ban hành |
| `publication_date` | Ngày công bố/đăng tải |
| `document_status` | Trạng thái quản lý dữ liệu |
| `official_source_url` | Nguồn chính thức |

Không sử dụng riêng `document_number` làm định danh duy nhất. Số hiệu phải được xét trong ngữ cảnh phạm vi, loại văn bản, cơ quan ban hành và thời gian.

Trạng thái dữ liệu đề xuất: `Imported`, `Pending Verification`, `Verified`, `Published`, `Archived`. Trạng thái dữ liệu phải tách khỏi trạng thái hiệu lực pháp lý.

### 9.3. DocumentArtifact

Lưu một dạng thể hiện hoặc bản dữ liệu nguồn của LegalDocument.

Các loại Artifact đề xuất:

- `ORIGINAL_HTML`
- `ORIGINAL_PDF`
- `ORIGINAL_DOCX`
- `STRUCTURED_JSON`
- `TEXT_EXTRACT`
- `CONSOLIDATED_VIEW`

Các thuộc tính quan trọng: `artifact_id`, `document_id`, `artifact_type`, `storage_uri`, `checksum`, `source_id`, `parser_version`, `created_at`, `verified`.

Bản HTML/PDF nguồn cần được lưu riêng với JSON được parser tạo ra. Khi parser được cải tiến, hệ thống tạo Artifact trích xuất mới thay vì ghi đè bản trích xuất cũ hoặc thay đổi nguồn gốc.

### 9.4. Provision

Đại diện cho một đơn vị cấu trúc của văn bản.

Các `provision_type` có thể gồm:

- Part, Chapter, Section, Subsection.
- Article, Clause, Point.
- Appendix, Table, Form.
- Preamble hoặc nội dung mở đầu không nằm trong cấu trúc điều khoản.

Thuộc tính chính: `provision_id`, `document_id`, `parent_id`, `provision_type`, `ordinal`, `label`, `heading`, `content`, `display_order`, `path`, `source_anchor`.

Không dùng số điều làm khóa chính vì một văn bản có thể có Điều 1a, Điều 1b hoặc các điều khoản được bổ sung, đánh số lại.

### 9.5. LegalRelation

Đại diện cho một quan hệ giữa hai văn bản hoặc hai đơn vị cấu trúc.

Thuộc tính:

- `relation_id`.
- `source_document_id`, `target_document_id`.
- `source_provision_id`, `target_provision_id` (tùy chọn).
- `relation_type`.
- `valid_from`, `valid_to`.
- `assertion_source`: Official Source, User Created, AI Suggested hoặc System Inferred.
- `verification_status`: Proposed, Verified, Rejected hoặc Disputed.
- `evidence_text`, `source_reference`.
- `created_by`, `verified_by`, `created_at`, `updated_at`.

Mọi quan hệ cần phân biệt nguồn tạo lập và trạng thái xác minh. Quan hệ AI đề xuất không được mặc định là Verified.

### 9.6. EffectEvent và EffectEventTarget

`EffectEvent` mô tả sự kiện pháp lý có khả năng làm phát sinh, thay đổi, đình chỉ, chấm dứt hoặc khôi phục hiệu lực.

`EffectEventTarget` xác định phạm vi bị tác động: toàn bộ văn bản hoặc một hay nhiều Provision.

Cần lưu ngày sự kiện, ngày bắt đầu hiệu lực thực tế, căn cứ và phạm vi điều chỉnh. Thiết kế phải cho phép xử lý trường hợp văn bản và các điều khoản trong văn bản có thời điểm hiệu lực khác nhau.

### 9.7. User, Workspace và WorkspaceMember

`User` đại diện tài khoản người dùng. Vai trò nghiệp vụ và trạng thái đăng nhập cần được tách biệt.

> **Lưu trữ trạng thái xác thực (Auth Ephemeral State):** Toàn bộ dữ liệu xác thực động có vòng đời ngắn (session/bearer token, verification token, bộ đếm rate limit, khóa idempotency) **không lưu trên cơ sở dữ liệu quan hệ**, mà lưu trên **Redis** theo cơ chế key-value có TTL (và tự động fallback sang bộ nhớ **RAM** in-memory khi môi trường chưa triển khai Redis). Cơ sở dữ liệu quan hệ chỉ lưu trữ danh tính bền vững (`User`), phân quyền và dữ liệu nghiệp vụ.

`Workspace` là không gian làm việc do người dùng chuyên môn sở hữu. Mỗi người dùng chuyên môn sở hữu tối đa một Workspace.

`WorkspaceMember` quản lý các thành viên khác được mời tham gia, gồm vai trò, trạng thái lời mời và quyền truy cập.

### 9.8. Collection và CollectionItem

`Collection` là tập tài liệu có mục đích cụ thể trong Workspace, ví dụ tham khảo, nghiên cứu, dự thảo hoặc tài liệu bổ sung.

`CollectionItem` tham chiếu tới một LegalDocument, ResourceDocument hoặc DraftDocument. Văn bản chính thức được tham chiếu, không sao chép nội dung vào Workspace.

Một văn bản chính thức có thể xuất hiện trong nhiều Collection mà không tạo ra nhiều bản sao dữ liệu pháp luật.

### 9.9. CollectionSequence

Đại diện cho chuỗi Collection có thứ tự, phục vụ tổ chức giai đoạn nghiên cứu hoặc phương án dự thảo.

Thứ tự Collection chỉ là cấu trúc làm việc; không mặc nhiên tạo ra hiệu lực sửa đổi pháp luật.

### 9.10. ResourceDocument

Đại diện cho tài liệu do người dùng tải lên hoặc tạo ra, chưa được xác nhận là văn bản pháp luật chính thức.

Cần lưu nguồn, người tải lên, quyền sử dụng, checksum, loại tài liệu, trạng thái kiểm tra an toàn và phạm vi truy cập.

### 9.11. DraftDocument và DraftVersion

`DraftDocument` là một bản dự thảo logic. `DraftVersion` là snapshot nội dung cụ thể của Draft tại một thời điểm.

DraftVersion cần lưu: `version_id`, `draft_id`, `version_number`, `parent_version_id`, `storage_uri`, `created_by`, `created_at`, `commit_message` và checksum.

Khôi phục phiên bản cũ phải tạo phiên bản làm việc mới; không xóa lịch sử phiên bản về sau.

### 9.12. DraftProvision và ProposedChange

`DraftProvision` lưu cấu trúc điều khoản của một DraftVersion.

`ProposedChange` mô tả thao tác dự kiến trên một hoặc nhiều điều khoản hiện hành. Nên sử dụng `ProposedChangeTarget` làm bảng liên kết để hỗ trợ một thay đổi tác động nhiều mục tiêu.

Các operation đề xuất:

- `INSERT`: bổ sung.
- `UPDATE`: sửa đổi nội dung.
- `REPLACE`: thay thế.
- `DELETE`: xóa nội dung trong phạm vi bản dự thảo.
- `SUSPEND`: đề xuất đình chỉ.
- `REINSTATE`: đề xuất khôi phục.
- `REPEAL`: đề xuất bãi bỏ.

Cần phân biệt thao tác xóa văn bản trong trình soạn thảo với việc bãi bỏ một quy định pháp luật.

### 9.13. Comment, Review và AuditLog

- `Comment`: bình luận gắn với tài liệu, phiên bản hoặc vị trí cụ thể.
- `Review`: ghi nhận người review, phiên bản được review, kết quả và nhận xét.
- `AuditLog`: lưu chủ thể, hành động, đối tượng, thời gian, kết quả và thông tin cần thiết phục vụ điều tra sự cố.

Audit log của các hành động quan trọng phải được bảo vệ khỏi sửa/xóa trái phép.

---

## 10. Danh mục quan hệ pháp lý

Danh mục quan hệ phải được quản lý như taxonomy có mã chuẩn. Không nên cho phép người dùng tự do nhập tên quan hệ mà không có loại chuẩn hóa.

### 10.1. Quan hệ sửa đổi và tác động hiệu lực

| Relation Code | Tên | Ý nghĩa |
|---|---|---|
| `AMENDS` | Sửa đổi | Sửa đổi nội dung văn bản hoặc điều khoản khác |
| `SUPPLEMENTS` | Bổ sung | Bổ sung điều, khoản, điểm hoặc nội dung mới |
| `REPLACES` | Thay thế | Thay thế một phần hoặc toàn bộ nội dung trước đó |
| `REPEALS` | Bãi bỏ | Bãi bỏ văn bản hoặc quy định trong phạm vi xác định |
| `ANNULS` | Hủy bỏ | Hủy bỏ theo căn cứ và thẩm quyền tương ứng |
| `SUSPENDS` | Đình chỉ | Đình chỉ hiệu lực hoặc thi hành |
| `REINSTATES` | Khôi phục | Khôi phục hiệu lực hoặc việc thi hành |
| `EXTENDS` | Gia hạn | Kéo dài thời hạn áp dụng |
| `CORRECTS` | Đính chính | Đính chính lỗi theo thủ tục tương ứng |
| `INVALIDATES` | Xác định không có hiệu lực | Ghi nhận việc văn bản/quy định không có hiệu lực theo quyết định có thẩm quyền |

Không phải quan hệ nào cũng áp dụng cho mọi loại văn bản hoặc mọi hệ thống pháp luật. Danh mục phải có cấu hình phạm vi áp dụng và được thẩm định chuyên môn.

### 10.2. Quan hệ hướng dẫn và triển khai

| Relation Code | Tên | Ý nghĩa |
|---|---|---|
| `GUIDES` | Hướng dẫn thi hành | Hướng dẫn áp dụng văn bản khác |
| `DETAILS` | Quy định chi tiết | Cụ thể hóa nội dung văn bản khác |
| `IMPLEMENTS` | Quy định thi hành | Quy định cách thức tổ chức thực hiện |
| `AUTHORIZES` | Trao thẩm quyền | Làm căn cứ trao thẩm quyền |
| `DELEGATES` | Phân cấp/ủy quyền | Quy định phân cấp hoặc ủy quyền |
| `EXECUTES` | Tổ chức thực hiện | Quy định hoạt động tổ chức thi hành |

### 10.3. Quan hệ viện dẫn và căn cứ

| Relation Code | Tên | Ý nghĩa |
|---|---|---|
| `CITES` | Viện dẫn | Văn bản nhắc hoặc viện dẫn văn bản khác |
| `BASED_ON` | Căn cứ ban hành | Văn bản được ban hành dựa trên văn bản khác |
| `REFERS_TO` | Tham chiếu | Có chỉ dẫn tới nội dung trong tài liệu khác |
| `DEFINES_TERM_FROM` | Kế thừa định nghĩa | Sử dụng khái niệm/định nghĩa từ tài liệu khác |
| `CROSS_REFERENCES` | Viện dẫn điều khoản | Tham chiếu điều, khoản hoặc điểm cụ thể |

### 10.4. Quan hệ nội dung và hệ thống

| Relation Code | Tên | Ý nghĩa |
|---|---|---|
| `COMPLEMENTS` | Bổ trợ | Bổ trợ nội dung quy định |
| `EXCEPTS` | Ngoại lệ | Đặt ra ngoại lệ đối với quy tắc khác |
| `CONFLICTS_WITH` | Có khả năng xung đột | Có dấu hiệu xung đột nội dung cần rà soát |
| `SUPERSEDES` | Kế tiếp/thay thế phạm vi áp dụng | Khuôn khổ mới thay thế khuôn khổ trước |
| `CONSOLIDATES` | Hợp nhất | Hợp nhất nội dung từ nhiều nguồn |
| `CODIFIES` | Pháp điển hóa | Hệ thống hóa quy định |
| `INTERPRETS` | Giải thích | Giải thích nội dung văn bản khác |
| `SIMILAR_TO` | Tương tự | Có nội dung tương đồng |
| `RELATED_TO` | Liên quan | Có liên quan để tham khảo |

`CONFLICTS_WITH`, `SIMILAR_TO` và `RELATED_TO` chủ yếu là quan hệ phân tích. Chúng không được thể hiện như kết luận pháp lý chính thức nếu chưa được xác minh.

### 10.5. Quan hệ ở cấp điều khoản

Ví dụ:

```text
Điều 1 Luật B
    └── AMENDS ──> Khoản 2 Điều 10 Luật A

Khoản 1 Điều 5 Nghị định C
    └── CITES ──> Điểm a Khoản 2 Điều 10 Luật A
```

Hệ thống phải hỗ trợ ánh xạ nhiều-nhiều giữa điều khoản nguồn và đích. Một điều khoản của văn bản sửa đổi có thể sửa nhiều điều khoản cũ; một điều khoản cũ cũng có thể được tác động bởi nhiều văn bản qua các thời điểm khác nhau.

### 10.6. Thuộc tính của quan hệ

| Thuộc tính | Mục đích |
|---|---|
| `relation_type` | Loại quan hệ chuẩn hóa |
| `valid_from`, `valid_to` | Thời gian quan hệ có hiệu lực/tác động |
| `source_reference` | Nguồn xác lập quan hệ |
| `evidence_text` | Trích dẫn làm căn cứ |
| `assertion_source` | Nguồn tạo lập: chính thức, thủ công, AI hoặc suy luận hệ thống |
| `verification_status` | Proposed, Verified, Rejected, Disputed |
| `confidence_score` | Điểm tin cậy nếu do mô hình tự động tạo |
| `created_by`, `verified_by` | Người tạo và người xác minh |
| `created_at`, `updated_at` | Lịch sử tạo và cập nhật |

### 10.7. Mức độ phân tích tác động

1. **Direct Relationship:** truy xuất quan hệ trực tiếp với văn bản hoặc điều khoản được chọn.
2. **Reverse Reference:** tìm văn bản khác đang viện dẫn hoặc phụ thuộc vào điều khoản mục tiêu.
3. **Transitive Impact:** mở rộng qua nhiều bước quan hệ để xác định văn bản có thể cần rà soát.

Kết quả ở mức gián tiếp chỉ là danh sách rà soát. Hệ thống không được tự kết luận mọi văn bản liên quan đều bị thay đổi hiệu lực.

---

## 11. Business Rules và ràng buộc dữ liệu

| ID | Business Rule |
|---|---|
| BR-001 | Văn bản pháp luật chính thức đã công khai không được chỉnh sửa nội dung trực tiếp |
| BR-002 | Sửa đổi, bổ sung, thay thế hoặc bãi bỏ phải được ghi nhận bằng văn bản/sự kiện pháp lý độc lập phù hợp |
| BR-003 | Bản HTML/JSON là Artifact của LegalDocument, không phải văn bản pháp luật độc lập |
| BR-004 | Mọi Artifact nguồn phải lưu nguồn và checksum nếu có thể |
| BR-005 | Dữ liệu pháp lý phải phân biệt trạng thái quản lý dữ liệu và trạng thái hiệu lực |
| BR-006 | Hiệu lực có thể khác nhau giữa toàn văn và từng Provision |
| BR-007 | Profile là tập hợp/phạm vi quản lý, không phải một văn bản pháp luật |
| BR-008 | Collection tham chiếu văn bản chính thức, không sao chép hoặc sở hữu bản gốc |
| BR-009 | Collection Sequence chỉ biểu diễn thứ tự làm việc/phương án; không tạo hiệu lực pháp lý |
| BR-010 | Workspace mặc định private |
| BR-011 | Mỗi người dùng chuyên môn sở hữu tối đa một Workspace |
| BR-012 | Collaborator chỉ được truy cập theo quyền đã cấp |
| BR-013 | Draft và dữ liệu trong Draft không được tự động công khai như văn bản chính thức |
| BR-014 | Mỗi DraftVersion phải được lưu độc lập và có thể truy xuất |
| BR-015 | Khôi phục phiên bản cũ phải tạo phiên bản mới, không xóa lịch sử |
| BR-016 | ProposedChange phải chỉ rõ loại thao tác và Provision mục tiêu khi có thể |
| BR-017 | Quan hệ do người dùng hoặc AI tạo phải được phân biệt với quan hệ đã xác minh từ nguồn chính thức |
| BR-018 | AI không được tự chuyển quan hệ sang Verified nếu không có quy trình phê duyệt được ủy quyền |
| BR-019 | Không đủ dữ liệu hiệu lực thì phải hiển thị trạng thái chưa đủ căn cứ thay vì suy đoán |
| BR-020 | Mọi thay đổi quan trọng đối với dữ liệu và quyền phải có audit trail |

### 11.1. Xử lý thời gian hiệu lực

Không nên chỉ lưu một trường `is_effective` dạng Boolean. Hệ thống cần hỗ trợ:

- Ngày ban hành, ngày ký và ngày công bố tách biệt.
- Ngày bắt đầu có hiệu lực.
- Ngày kết thúc hiệu lực nếu xác định được.
- Hiệu lực từng phần hoặc theo từng điều khoản.
- Điều khoản chuyển tiếp.
- Đình chỉ, khôi phục, sửa đổi, thay thế và bãi bỏ.
- Trạng thái chưa đủ dữ liệu để kết luận.

Nên xem xét quản lý hai trục thời gian:

- **Valid Time:** thời gian thông tin/quy định có hiệu lực trong thực tế.
- **Transaction Time:** thời gian hệ thống ghi nhận thông tin.

Ví dụ, một quan hệ sửa đổi có hiệu lực từ ngày 01/01 nhưng chỉ được nhập vào LexImpact ngày 10/01. Hệ thống phải lưu được cả hai thời điểm.

### 11.2. Nguyên tắc hợp nhất dữ liệu

Bản hợp nhất phục vụ tra cứu phải:

- Được tạo từ các văn bản nguồn và sự kiện pháp lý đã xác minh.
- Gắn với ngày/mốc thời gian cụ thể.
- Cho biết các văn bản nguồn cấu thành.
- Giữ liên kết tới điều khoản gốc và văn bản sửa đổi.
- Có nhãn rõ ràng là bản tổng hợp do hệ thống tạo, trừ khi đó là bản hợp nhất chính thức từ nguồn có thẩm quyền.

---

## 12. User Stories và Acceptance Criteria

### 12.1. Public Reader

#### US-PUB-01 – Tra cứu văn bản

Là người dùng phổ thông, tôi muốn tìm kiếm văn bản theo tên, số hiệu hoặc nội dung để nhanh chóng tìm được quy định cần tra cứu.

**Acceptance Criteria:**

- Có thể tìm kiếm theo tiêu đề, số hiệu và toàn văn.
- Có thể tìm kiếm theo tên/số điều, khoản hoặc điểm khi dữ liệu cấu trúc cho phép.
- Có thể lọc theo loại văn bản, cơ quan ban hành và thời gian.
- Kết quả dẫn tới đúng văn bản và vị trí nội dung.

#### US-PUB-02 – Kiểm tra hiệu lực tại thời điểm

Là người dùng phổ thông, tôi muốn chọn ngày cụ thể để biết văn bản hoặc điều khoản có hiệu lực tại thời điểm đó hay không.

**Acceptance Criteria:**

- Có thể chọn ngày tra cứu.
- Hiển thị trạng thái hiệu lực tại ngày đã chọn.
- Hiển thị sự kiện và căn cứ làm thay đổi trạng thái.
- Nếu thiếu dữ liệu, hiển thị rõ trạng thái chưa đủ căn cứ.

#### US-PUB-03 – Xem lịch sử sửa đổi

Là người dùng phổ thông, tôi muốn biết văn bản đã được sửa đổi như thế nào.

**Acceptance Criteria:**

- Hiển thị các văn bản sửa đổi, bổ sung, thay thế hoặc bãi bỏ có liên quan.
- Hiển thị thời điểm tác động.
- Cho phép đi tới điều khoản tương ứng.
- Phân biệt thay đổi toàn văn và thay đổi một phần.

### 12.2. Legal Professional

#### US-PRO-01 – Khởi tạo Workspace

Là người dùng chuyên môn, tôi muốn có Workspace riêng để tổ chức tài liệu nghiên cứu và dự thảo.

**Acceptance Criteria:**

- Một tài khoản chuyên môn sở hữu tối đa một Workspace.
- Workspace mặc định private.
- Có thể mời thành viên theo quyền.

#### US-PRO-02 – Tạo Collection

Là người dùng chuyên môn, tôi muốn tạo Collection để phân loại các văn bản phục vụ một chủ đề nghiên cứu.

**Acceptance Criteria:**

- Có thể tạo, đổi tên, lưu trữ và xóa Collection theo quyền.
- Có thể thêm hoặc loại bỏ tài liệu.
- Văn bản chính thức được tham chiếu thay vì sao chép.
- Một văn bản có thể xuất hiện trong nhiều Collection.

#### US-PRO-03 – Tạo chuỗi Collection

Là người dùng chuyên môn, tôi muốn sắp xếp Collection theo thứ tự để thể hiện các giai đoạn hoặc phương án làm việc.

**Acceptance Criteria:**

- Có thể tạo chuỗi và thay đổi thứ tự.
- Có thể xem khác biệt giữa các Collection.
- Hệ thống không coi thứ tự đó là hiệu lực pháp lý.

#### US-PRO-04 – Tạo dự thảo

Là người soạn thảo, tôi muốn tạo dự thảo dựa trên văn bản hiện hành để đề xuất sửa đổi hoặc bổ sung.

**Acceptance Criteria:**

- Có thể chọn văn bản nền.
- Có thể tạo dự thảo và chỉnh sửa cấu trúc điều khoản.
- Có thể thêm, sửa, xóa và di chuyển nội dung trong phạm vi dự thảo.
- Hệ thống lưu lịch sử phiên bản.
- Nội dung văn bản nền không bị thay đổi.

#### US-PRO-05 – So sánh phiên bản

Là người soạn thảo, tôi muốn so sánh hai phiên bản để nhận biết nội dung được thêm, xóa hoặc sửa.

**Acceptance Criteria:**

- Hiển thị phần thêm, xóa và thay đổi.
- Hiển thị người tạo và thời điểm.
- Có thể so sánh ở cấp văn bản hoặc điều khoản.

#### US-PRO-06 – Liên kết thay đổi với điều khoản gốc

Là người soạn thảo, tôi muốn chỉ định điều khoản dự thảo đang tác động tới điều khoản nào của văn bản hiện hành.

**Acceptance Criteria:**

- Chọn được văn bản và Provision mục tiêu.
- Chọn được operation.
- Ghi được lý do và dẫn chứng.
- Quan hệ dự kiến được lưu tách biệt với quan hệ chính thức đã xác minh.

#### US-PRO-07 – Phân tích tác động

Là người làm công tác pháp luật, tôi muốn tìm văn bản có thể chịu ảnh hưởng từ một thay đổi dự kiến.

**Acceptance Criteria:**

- Tìm văn bản viện dẫn điều khoản mục tiêu.
- Tìm văn bản có quan hệ hướng dẫn hoặc chi tiết hóa.
- Phân nhóm ảnh hưởng trực tiếp và gián tiếp.
- Hiển thị đường dẫn quan hệ và dẫn chứng.
- Người dùng có thể xác nhận hoặc loại bỏ kết quả.

### 12.3. Workspace Collaborator

#### US-COL-01 – Nhận xét dự thảo

Là thành viên được mời, tôi muốn bình luận tại một điều khoản cụ thể để góp ý cho người soạn thảo.

#### US-COL-02 – Đề xuất chỉnh sửa

Là thành viên có quyền, tôi muốn đề xuất thay đổi mà không ghi đè nội dung của tác giả.

#### US-COL-03 – Review dự thảo

Là người review, tôi muốn chấp thuận, từ chối hoặc yêu cầu chỉnh sửa đối với một phiên bản cụ thể.

### 12.4. Legal Data Curator

#### US-DATA-01 – Nhập văn bản chính thức

Là Curator, tôi muốn nhập văn bản từ nguồn được phép khai thác để đưa vào kho dữ liệu chung.

**Acceptance Criteria:**

- Lưu nguồn và thời gian nhập.
- Lưu Artifact gốc.
- Parse nội dung và metadata.
- Có thể kiểm tra cấu trúc Provision.
- Chỉ được công khai theo quy trình xác minh.

#### US-DATA-02 – Xác minh quan hệ pháp lý

Là Curator, tôi muốn kiểm tra quan hệ giữa văn bản mới và các văn bản đã tồn tại.

**Acceptance Criteria:**

- Có thể xem quan hệ được đề xuất.
- Có thể xác nhận, từ chối hoặc chỉnh sửa.
- Lưu người xác minh, thời gian và căn cứ.
- Có thể xác định phạm vi tác động ở cấp Provision.

### 12.5. AI Service

#### US-AI-01 – Đề xuất quan hệ

Là dịch vụ AI, tôi muốn phân tích nội dung để phát hiện quan hệ tiềm năng giữa các văn bản.

Kết quả tối thiểu gồm:

- Văn bản nguồn và đích.
- Provision nguồn và đích nếu xác định được.
- Loại quan hệ đề xuất.
- Đoạn dẫn chứng.
- Điểm tin cậy nếu mô hình cung cấp.
- Phiên bản mô hình và thời điểm phân tích.

Kết quả phải được lưu ở trạng thái `Proposed`, không tự chuyển thành `Verified`.

---

## 13. Scenarios

### 13.1. Scenario 01 – Người dùng phổ thông tra cứu quy định

**Tác nhân:** Public Reader.  
**Tiền điều kiện:** Không cần đăng nhập; Profile được tra cứu ở trạng thái Public.

**Luồng chính:**

1. Người dùng truy cập LexImpact.
2. Nhập từ khóa, ví dụ “hợp đồng lao động”.
3. Hệ thống tìm trong Profile công khai.
4. Hệ thống hiển thị danh sách kết quả.
5. Người dùng chọn một văn bản.
6. Hệ thống hiển thị metadata, nội dung HTML và cấu trúc điều khoản nếu có.
7. Người dùng chọn điều khoản cần đọc.
8. Hệ thống hiển thị quan hệ pháp lý có liên quan.
9. Người dùng chọn ngày tra cứu hiệu lực.
10. Hệ thống hiển thị trạng thái, căn cứ và cảnh báo dữ liệu nếu cần.

**Luồng thay thế:**

- Không tìm được kết quả: gợi ý điều chỉnh từ khóa.
- Không có JSON: hiển thị Artifact HTML/PDF nguồn phù hợp.
- Văn bản chưa xác minh đầy đủ: hiển thị trạng thái và nguồn, không trình bày như dữ liệu đã xác minh.

### 13.2. Scenario 02 – Luật sư tạo dự thảo sửa đổi luật

**Tác nhân:** Legal Professional.  
**Tiền điều kiện:** Người dùng đã đăng nhập và có Workspace.

**Luồng chính:**

1. Người dùng mở Workspace.
2. Tạo Collection “Sửa đổi Luật A”.
3. Tìm Luật A trong Public Repository.
4. Thêm Luật A vào Collection dưới dạng reference.
5. Tạo DraftDocument dựa trên Luật A.
6. Chỉnh sửa Khoản 2 Điều 10 trong bản dự thảo.
7. Hệ thống lưu DraftVersion mới.
8. Người dùng tạo ProposedChange liên kết với Khoản 2 Điều 10 của Luật A.
9. Chọn operation `UPDATE` và nhập lý do.
10. Hệ thống lưu thay đổi dự kiến.
11. Người dùng chạy phân tích tác động.
12. Hệ thống tìm văn bản có quan hệ viện dẫn hoặc phụ thuộc.
13. Hệ thống hiển thị kết quả cùng nguồn dẫn chứng.
14. Người dùng kiểm tra kết quả và chia sẻ dự thảo để review.

**Hậu điều kiện:**

- Luật A trong kho chung không thay đổi.
- DraftDocument có phiên bản mới.
- ProposedChange được lưu trong phạm vi Workspace.
- Kết quả tác động có thể truy xuất và kiểm tra.

### 13.3. Scenario 03 – Quản lý văn bản sửa đổi chính thức

**Tác nhân:** Legal Data Curator.

**Luồng chính:**

1. Curator nhập văn bản sửa đổi từ nguồn chính thức được phép khai thác.
2. Hệ thống tạo LegalDocument độc lập.
3. Hệ thống lưu Artifact nguồn và checksum.
4. Parser phân tích metadata và Provision.
5. Hệ thống đề xuất quan hệ giữa văn bản mới và văn bản cũ.
6. Curator kiểm tra văn bản và điều khoản nguồn/đích.
7. Curator xác nhận hoặc từ chối quan hệ.
8. Hệ thống lưu sự kiện pháp lý và khoảng hiệu lực theo dữ liệu đã xác minh.
9. Public Repository hiển thị văn bản mới và lịch sử liên quan.

**Hậu điều kiện:**

- Văn bản cũ vẫn được lưu nguyên trạng.
- Văn bản mới tồn tại độc lập.
- Quan hệ và căn cứ được lưu.
- Việc tra cứu lịch sử theo ngày có thể tái hiện từ dữ liệu đã xác minh.

### 13.4. Scenario 04 – AI hỗ trợ phát hiện ảnh hưởng

**Tác nhân:** Legal Professional và AI Service.

**Luồng chính:**

1. Người dùng chọn Draft và các ProposedChange cần phân tích.
2. Hệ thống gửi nội dung/phạm vi được phép tới dịch vụ AI.
3. AI tìm các quan hệ viện dẫn, hướng dẫn, bổ trợ hoặc phụ thuộc tiềm năng.
4. AI trả về văn bản/điều khoản đề xuất, loại quan hệ, dẫn chứng và điểm tin cậy nếu có.
5. Hệ thống lưu kết quả ở trạng thái Proposed.
6. Người dùng chuyên môn kiểm tra từng kết quả.
7. Người dùng xác nhận, từ chối hoặc đánh dấu cần rà soát.
8. Hệ thống lưu người xác nhận và lịch sử quyết định.

**Hậu điều kiện:** Quan hệ chưa được xác nhận không được trình bày như quan hệ pháp lý chính thức.

---

## 14. Yêu cầu phi chức năng

Các chỉ tiêu dưới đây là baseline đề xuất và cần được kiểm tra lại theo quy mô dữ liệu, tải truy cập và ngân sách triển khai.

| ID | Nhóm | Yêu cầu |
|---|---|---|
| NFR-001 | Performance | P95 tìm kiếm thông thường dưới 2 giây trong điều kiện tải mục tiêu |
| NFR-002 | Performance | P95 tải trang văn bản dưới 3 giây với nội dung đã được lưu trữ/cache phù hợp |
| NFR-003 | Scalability | Có thể mở rộng độc lập database, object storage và search service |
| NFR-004 | Availability | Mục tiêu uptime ban đầu 99,5%/tháng |
| NFR-005 | Security | Mọi request tới dữ liệu riêng phải xác thực và kiểm tra quyền ở backend |
| NFR-006 | Security | Mã hóa dữ liệu khi truyền; dữ liệu nhạy cảm cần được bảo vệ khi lưu trữ |
| NFR-007 | Security | Quản lý session/token xác thực, rate limit và chống truy cập trái phép lưu trên Redis (fallback RAM in-memory khi chưa có Redis), không lưu trạng thái phiên trên DB quan hệ |
| NFR-008 | Data Integrity | Văn bản chính thức không bị ghi đè |
| NFR-009 | Traceability | Mọi thay đổi quan trọng có lịch sử và người thực hiện |
| NFR-010 | Backup | Có backup, kiểm tra backup và quy trình phục hồi |
| NFR-011 | Search | Hỗ trợ tìm kiếm tiếng Việt có dấu và không dấu |
| NFR-012 | Search | Hỗ trợ truy vấn chính xác theo số hiệu và cấu trúc điều khoản |
| NFR-013 | Usability | Hỗ trợ desktop và mobile |
| NFR-014 | Accessibility | Hướng tới WCAG 2.2 AA |
| NFR-015 | Maintainability | Có thể cập nhật taxonomy mà không phải thay đổi toàn bộ schema |
| NFR-016 | Audit | Lưu nhật ký truy cập và thao tác quan trọng |
| NFR-017 | Interoperability | Hỗ trợ nhập/xuất các định dạng phù hợp như JSON, HTML, DOCX và PDF |
| NFR-018 | Privacy | Có cơ chế đáp ứng yêu cầu bảo vệ dữ liệu cá nhân |
| NFR-019 | AI Governance | Kết quả AI phải có nguồn/dẫn chứng, trạng thái và khả năng kiểm tra |
| NFR-020 | Recovery | Baseline RPO ≤ 24 giờ, RTO ≤ 8 giờ; cần xác nhận theo mức độ quan trọng của dịch vụ |

---

## 15. Ràng buộc pháp lý, quyền riêng tư và bảo mật

### 15.1. Tính xác thực của dữ liệu

Hệ thống phải xác định rõ:

- Nguồn nào là nguồn chính thức.
- Tài liệu nào là Artifact gốc.
- Tài liệu nào là bản trích xuất từ parser.
- Tài liệu nào là bản hợp nhất do hệ thống tạo.
- Tài liệu nào do người dùng tải lên.
- Tài liệu nào do AI tạo hoặc đề xuất.

Nên có trường `document_authenticity_status` với các giá trị tham khảo:

- `OFFICIAL_VERIFIED`
- `OFFICIAL_NOT_VERIFIED`
- `USER_UPLOADED`
- `USER_GENERATED`
- `AI_GENERATED`
- `SYSTEM_CONSOLIDATED`

Không trình bày bản hợp nhất do hệ thống tạo như văn bản hợp nhất chính thức nếu không có căn cứ xác nhận từ nguồn có thẩm quyền.

### 15.2. Quản lý hiệu lực

Legal Effectivity Engine phải có khả năng xử lý:

- Hiệu lực toàn bộ hoặc một phần.
- Thời điểm hiệu lực riêng của từng điều khoản.
- Điều khoản chuyển tiếp.
- Đình chỉ và khôi phục.
- Sửa đổi, thay thế và bãi bỏ.
- Nhiều sự kiện pháp lý tác động lên cùng một điều khoản.
- Dữ liệu chưa đủ để xác định tình trạng.

Kết quả phải kèm căn cứ và mức độ xác minh. Không được chỉ dựa vào một cờ `is_effective`.

### 15.3. Phân biệt văn bản chính thức và tài liệu nội bộ

Các loại tài liệu cần được phân loại, tối thiểu gồm:

- Văn bản quy phạm pháp luật.
- Văn bản hành chính hoặc văn bản áp dụng pháp luật.
- Văn bản nội bộ của tổ chức/doanh nghiệp.
- Quy trình và chính sách nội bộ.
- Tài liệu nghiên cứu và bình luận pháp lý.
- Ý kiến tư vấn.
- Dự thảo.
- Tài liệu tham khảo khác.

Tài liệu người dùng tải lên không mặc nhiên trở thành văn bản pháp luật chính thức.

### 15.4. Bảo vệ dữ liệu cá nhân

Workspace có thể chứa dữ liệu cá nhân và dữ liệu của khách hàng. Hệ thống cần:

- Có chính sách xử lý dữ liệu và thông báo phù hợp.
- Phân quyền truy cập và giới hạn mục đích sử dụng.
- Xác định thời hạn lưu trữ và quy trình xử lý yêu cầu của chủ thể dữ liệu.
- Quản lý nhà cung cấp xử lý dữ liệu.
- Đánh giá việc chuyển dữ liệu ra nước ngoài khi có liên quan.
- Có quy trình phát hiện, xử lý và ghi nhận sự cố.

Các yêu cầu cụ thể cần được đối chiếu với quy định pháp luật Việt Nam có hiệu lực tại thời điểm triển khai.

### 15.5. Bảo mật thông tin khách hàng và bí mật nghề nghiệp

- Workspace mặc định private.
- Không sử dụng tài liệu riêng để huấn luyện mô hình AI nếu chưa có căn cứ và sự cho phép cần thiết.
- Không gửi tài liệu bí mật tới nhà cung cấp AI bên ngoài khi chưa đánh giá rủi ro và điều kiện xử lý dữ liệu.
- Cho phép giới hạn quyền theo Workspace và Collection.
- Có audit đối với hành vi tải xuống, chia sẻ và thay đổi quyền.
- Cho phép thu hồi quyền truy cập.

### 15.6. Quyền sở hữu trí tuệ và quyền sử dụng dữ liệu

Cần phân biệt văn bản pháp luật thuộc nhóm không được bảo hộ quyền tác giả theo quy định với tài liệu phân tích, bình luận, sách, giáo trình, bản dịch hoặc bộ dữ liệu do bên thứ ba biên soạn.

Không suy rộng rằng mọi tài liệu liên quan đến pháp luật đều được tự do sao chép hoặc tái phân phối. Cần lưu nguồn, điều kiện cấp phép và phạm vi sử dụng của tài liệu bên ngoài.

### 15.7. Điều kiện khai thác nguồn dữ liệu

Việc nguồn cho phép xem công khai không tự động đồng nghĩa với việc được phép tải hàng loạt, thu thập tự động hoặc tái phân phối toàn bộ dữ liệu. Trước khi nhập dữ liệu từ nguồn bên ngoài, cần kiểm tra:

- Điều kiện khai thác và tái sử dụng dữ liệu.
- Điều khoản sử dụng của nguồn.
- Giới hạn kỹ thuật hoặc chính sách truy cập.
- Quyền đối với tài liệu đính kèm và nội dung bên thứ ba.
- Tần suất truy cập và yêu cầu ghi nhận nguồn.

### 15.8. AI và kiểm soát của con người

- AI chỉ đưa ra đề xuất, không tự xác lập hiệu lực pháp lý.
- Kết quả AI phải có dẫn chứng từ tài liệu nguồn.
- Phải lưu phiên bản mô hình và thời điểm xử lý.
- Người có chuyên môn phải có khả năng xác nhận, từ chối hoặc chỉnh sửa.
- Dữ liệu private không được đưa vào mô hình hoặc nhà cung cấp bên ngoài ngoài phạm vi được phép.
- Phải có cơ chế báo lỗi và truy xuất kết quả đã tạo.

### 15.9. Ràng buộc người dùng

| ID | Ràng buộc |
|---|---|
| UR-01 | Người dùng phổ thông chỉ truy cập Profile và tài liệu công khai |
| UR-02 | Người dùng không được sửa trực tiếp nội dung văn bản chính thức |
| UR-03 | Người dùng chuyên môn sở hữu tối đa một Workspace |
| UR-04 | Workspace mặc định private |
| UR-05 | Thành viên chỉ thao tác trong phạm vi quyền được cấp |
| UR-06 | Chỉ vai trò được ủy quyền mới được xác minh/công khai dữ liệu chính thức |
| UR-07 | Người tải tài liệu lên chịu trách nhiệm về quyền và nguồn gốc tài liệu theo điều kiện sử dụng |
| UR-08 | Không được truy cập dữ liệu Workspace khác trái phép |
| UR-09 | Quan hệ do người dùng tạo phải phân biệt với quan hệ chính thức đã xác minh |
| UR-10 | Kết quả AI không tự động trở thành kết luận pháp lý đã xác minh |

---

## 16. Phân chia phiên bản triển khai

### 16.1. Version 1 – Public Legal Repository (MVP)

**Mục tiêu:** tạo kho tra cứu có chất lượng dữ liệu và khả năng tìm kiếm đáng tin cậy.

Phạm vi:

- Quản lý Profile.
- Nhập và lưu văn bản.
- Lưu HTML/PDF nguồn và JSON đã phân tích.
- Quản lý metadata và nguồn.
- Tìm kiếm văn bản và điều khoản.
- Hiển thị nội dung.
- Hiển thị trạng thái hiệu lực và lịch sử sửa đổi theo dữ liệu đã xác minh.
- Quản lý quan hệ pháp lý cơ bản ở cấp văn bản.

### 16.2. Version 2 – Professional Workspace

**Mục tiêu:** chuyển LexImpact thành môi trường làm việc cho người dùng chuyên môn.

Phạm vi:

- Tài khoản và xác thực.
- Workspace và Collection.
- Collection Sequence.
- Tài liệu bổ sung.
- Draft editor.
- Draft Version, diff và khôi phục.
- Comment và review.
- Tạo quan hệ thủ công ở cấp văn bản và điều khoản.
- ProposedChange.
- Phân tích tác động từ các quan hệ đã có.
- Xuất dự thảo.

### 16.3. Version 3 – AI-assisted Legal Intelligence

**Mục tiêu:** hỗ trợ tự động hóa việc phát hiện quan hệ và rà soát tác động.

Phạm vi:

- AI trích xuất cấu trúc và tham chiếu.
- AI đề xuất quan hệ giữa văn bản.
- AI nhận diện điều khoản được viện dẫn.
- AI đề xuất văn bản cần rà soát.
- AI tóm tắt thay đổi giữa các phiên bản.
- Quy trình người dùng kiểm duyệt và xác nhận kết quả.

Chất lượng AI phụ thuộc vào dữ liệu được chuẩn hóa và quan hệ đã được xác minh. Vì vậy, AI không phải điều kiện tiên quyết của MVP.

---

## 17. Tiêu chí nghiệm thu tổng thể

| Nhóm | Tiêu chí nghiệm thu |
|---|---|
| Data Integrity | Không ghi đè nội dung nguồn của văn bản chính thức |
| Data Provenance | Có nguồn, checksum và lịch sử nhập/xử lý phù hợp |
| Document Structure | Cấu trúc điều khoản được lưu theo quan hệ cha–con |
| Search | Tìm được văn bản theo số hiệu, tiêu đề và nội dung |
| Legal History | Có thể truy xuất sự kiện sửa đổi và trạng thái theo mốc thời gian trong phạm vi dữ liệu đã xác minh |
| Workspace | Không truy cập được dữ liệu Workspace ngoài phạm vi quyền |
| Collection | Một văn bản chính thức có thể được tham chiếu trong nhiều Collection mà không nhân bản nội dung |
| Draft | Có lịch sử phiên bản, diff và khả năng truy xuất phiên bản cũ |
| Proposed Change | Liên kết được thay đổi dự kiến với Provision mục tiêu |
| Legal Relation | Hỗ trợ quan hệ cấp văn bản và cấp điều khoản, có nguồn và trạng thái xác minh |
| Impact Analysis | Truy xuất được văn bản viện dẫn hoặc phụ thuộc theo dữ liệu quan hệ hiện có |
| AI | Đề xuất có dẫn chứng và không tự được coi là dữ liệu đã xác minh |
| Security | Có xác thực, phân quyền và audit cho các thao tác quan trọng |

---

## 18. Giả định và vấn đề cần xác nhận

### 18.1. Giả định hiện tại

1. Giai đoạn đầu tập trung vào hệ thống pháp luật Việt Nam.
2. Public Repository chỉ lưu dữ liệu có nguồn gốc xác định và được phép khai thác.
3. Profile Public cho phép người dùng truy cập các tài liệu đủ điều kiện công khai trong Profile.
4. Người dùng chuyên môn sở hữu một Workspace.
5. Workspace có thể mời collaborator theo quyền.
6. Collection không có hiệu lực pháp lý độc lập.
7. Draft không được hiển thị như văn bản chính thức.
8. AI chỉ hỗ trợ trích xuất, đề xuất và phân tích.
9. Chức năng ký số và phát hành chính thức không nằm trong MVP.

### 18.2. Vấn đề cần chủ dự án xác nhận

| ID | Vấn đề | Phương án mặc định đề xuất |
|---|---|---|
| DEC-01 | Profile chứa gì? | Tập hợp văn bản trong một phạm vi pháp luật/tổ chức |
| DEC-02 | Collection có sao chép văn bản chính thức không? | Không; chỉ tham chiếu văn bản gốc |
| DEC-03 | Collection có được công khai không? | Không trong MVP; private mặc định |
| DEC-04 | Có cho phép nhiều người cùng Workspace không? | Có, qua WorkspaceMember |
| DEC-05 | Một Draft có thể dựa trên nhiều văn bản không? | Có, thông qua nhiều liên kết nền/ProposedChange |
| DEC-06 | Một Draft có thể sửa nhiều văn bản không? | Có |
| DEC-07 | Quan hệ pháp lý có quản lý theo thời gian không? | Có, bắt buộc |
| DEC-08 | Có lưu Artifact PDF gốc không? | Có nếu nguồn cung cấp và điều kiện khai thác cho phép |
| DEC-09 | Có hỗ trợ tài liệu ngoài văn bản pháp luật không? | Có, qua ResourceDocument |
| DEC-10 | AI có được tự công khai quan hệ không? | Không |
| DEC-11 | Collection Sequence có thay đổi hiệu lực pháp luật không? | Không |
| DEC-12 | Có bản hợp nhất tự sinh không? | Có thể có, nhưng phải gắn nhãn và dẫn nguồn rõ ràng |
| DEC-13 | Quy trình xác minh và công khai dữ liệu chính thức gồm những bước nào? | Cần chủ dự án/đơn vị dữ liệu xác định |
| DEC-14 | Mô hình quyền trong Workspace có những vai trò nào? | Owner, Editor, Reviewer, Viewer; có thể mở rộng |
| DEC-15 | Dự thảo có cần nhánh/phương án song song từ V2 không? | Có thể hoãn sang P2 nếu chưa cần cộng tác phức tạp |

---

## 19. Tài liệu tham chiếu

Các hệ thống được tham khảo về cách tổ chức chức năng, không phải nguồn để sao chép nguyên trạng giao diện hoặc nghiệp vụ:

- [Cơ sở dữ liệu quốc gia về văn bản pháp luật](https://vbpl.vn/) – tham khảo cấu trúc tra cứu, metadata, hiệu lực và văn bản liên quan.
- [Google Docs](https://docs.google.com/) – tham khảo trình soạn thảo, bình luận, đề xuất chỉnh sửa và lịch sử phiên bản.
- [GitHub](https://github.com/) – tham khảo lịch sử thay đổi, diff, branch và review.

**Lưu ý:** Các quy định pháp luật được áp dụng cho sản phẩm phải được đối chiếu với văn bản chính thức và tình trạng hiệu lực tại thời điểm triển khai. Danh mục quy định và quy trình pháp lý không nên được hard-code cố định; cần có khả năng cấu hình và cập nhật theo thời gian.

---

**Kết thúc tài liệu SRS – LexImpact**
