import type { LegalDocument, ProblemDetails } from "./types";

export const AI_REVIEW_INSTRUCTION_MAX = 500;

const reviewedAtFormatter = new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short",
    timeStyle: "medium",
});

export function getReferenceDocuments(
    documents: LegalDocument[],
    activeDocumentId: string | null,
    workspaceId: string,
): LegalDocument[] {
    return documents.filter(
        (doc) =>
            doc.id !== activeDocumentId &&
            (!workspaceId || !doc.workspace_id || doc.workspace_id === workspaceId),
    );
}

export function formatReviewedAt(iso: string): string {
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? iso : reviewedAtFormatter.format(parsed);
}

export function formatAiReviewError(status: number, problem?: ProblemDetails): string {
    const code = (problem?.code ?? problem?.error_code ?? "").toUpperCase();
    const type = (problem?.type ?? "").toLowerCase();

    if (status === 403) {
        return "Bạn chỉ có quyền xem (VIEWER) trong workspace này và không thể chạy AI Review.";
    }
    if (status === 422) {
        if (code === "CONTENT_TOO_LARGE" || type.includes("content-too-large")) {
            return "Nội dung văn bản vượt quá giới hạn 30.000 ký tự cho mỗi lần AI Review.";
        }
        if (code === "INVALID_REFERENCE_DOCUMENT" || type.includes("invalid-reference-document")) {
            return "Văn bản đối chiếu không hợp lệ (không thể chọn trùng văn bản đang mở).";
        }
        return problem?.detail
            ? `Không thể rà soát văn bản (422): ${problem.detail}`
            : "Nội dung văn bản quá dài (tối đa 30.000 ký tự) hoặc văn bản đối chiếu không hợp lệ.";
    }
    if (status === 503) {
        return "Dịch vụ AI tạm thời không khả dụng hoặc hết thời gian chờ. Nội dung bạn đang soạn vẫn được giữ nguyên.";
    }
    if (status === 400) {
        return problem?.detail
            ? `Yêu cầu AI Review không hợp lệ: ${problem.detail}`
            : "Yêu cầu AI Review không hợp lệ (kiểm tra hướng dẫn tối đa 500 ký tự).";
    }
    if (status === 401) {
        return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại trước khi chạy AI Review.";
    }
    if (status === 404) {
        return "Không tìm thấy văn bản đích hoặc văn bản đối chiếu trong workspace hiện tại.";
    }
    if (status === 429) {
        return "Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau ít phút.";
    }
    if (status === 0) {
        return "Không thể kết nối tới máy chủ API. Nội dung bạn đang soạn vẫn được giữ nguyên.";
    }
    return problem?.detail || problem?.title || `AI Review thất bại (HTTP ${status}).`;
}
