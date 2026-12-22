"""Định nghĩa siêu dữ liệu chẩn đoán lỗi (Diagnostic Metadata) cho từng Test Case.

Mỗi bài test bắt buộc gắn `@tc_meta(...)` để khi xảy ra FAIL, log thực thi và báo cáo
chỉ rõ ngay lập tức:
- Lỗi gì, thuộc nhóm kiểm thử nào (`tc_id`, `group`, `title`)
- Thuộc module nghiệp vụ nào và file/dòng mã nguồn nào (`target_module`, `source_location`)
- Mức độ nghiêm trọng (`CRITICAL` | `HIGH` | `MEDIUM` | `LOW`)
- Quyết định điều phối (`SỬA GẤP (Hotfix trước Production)` | `GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)`)
- Hướng khắc phục cụ thể (`remediation`)
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Callable, Literal, TypeVar

SeverityLevel = Literal["CRITICAL", "HIGH", "MEDIUM", "LOW"]
TriageDecision = Literal[
    "SỬA GẤP (Hotfix trước Production)",
    "GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
]

F = TypeVar("F", bound=Callable[..., object])


@dataclass(frozen=True)
class TestCaseMeta:
    tc_id: str
    group: str
    title: str
    target_module: str
    source_location: str
    severity: SeverityLevel
    triage: TriageDecision
    expected_contract: str
    remediation: str

    def to_dict(self) -> dict[str, str]:
        return asdict(self)

    def format_diagnostic_banner(self) -> str:
        return (
            f"\n[CHẨN ĐOÁN LỖI TỰ ĐỘNG - {self.tc_id}] {self.title}\n"
            f"  • Nhóm kiểm thử   : {self.group}\n"
            f"  • Module nghi vấn : {self.target_module}\n"
            f"  • Vị trí mã nguồn : {self.source_location}\n"
            f"  • Độ nghiêm trọng : {self.severity}\n"
            f"  • Khuyến nghị xử lý: {self.triage}\n"
            f"  • Kỳ vọng hợp đồng: {self.expected_contract}\n"
            f"  • Hướng khắc phục : {self.remediation}"
        )


def tc_meta(
    *,
    tc_id: str,
    group: str,
    title: str,
    target_module: str,
    source_location: str,
    severity: SeverityLevel,
    triage: TriageDecision,
    expected_contract: str,
    remediation: str,
) -> Callable[[F], F]:
    """Gắn metadata chẩn đoán vào hàm test Pytest."""
    meta = TestCaseMeta(
        tc_id=tc_id,
        group=group,
        title=title,
        target_module=target_module,
        source_location=source_location,
        severity=severity,
        triage=triage,
        expected_contract=expected_contract,
        remediation=remediation,
    )

    def decorator(func: F) -> F:
        setattr(func, "_tc_meta", meta)
        return func

    return decorator
