"""CivicPulse FastAPI application entry point."""

from __future__ import annotations

from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
import uuid

from fastapi import APIRouter, Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .auth import get_optional_user, hash_password, require_roles, sign_token, verify_password
from .config import build_public_url, settings
from .database import (
    db_session,
    row_to_issue,
    row_to_report,
    row_to_timeline,
    row_to_user_public,
)
from .intelligence import (
    CATEGORY_DEFAULT_DEPARTMENT,
    build_issue_title,
    compute_age_days,
    compute_hotspots,
    compute_severity_metrics,
    find_similar_issues,
    haversine_distance_meters,
    resolve_kolhapur_address_hint,
    should_merge_report,
    utc_now_iso,
)
from .models import (
    AssignRequest,
    AuthResponse,
    CategoryEnum,
    DepartmentAnalyticsItem,
    HealthResponse,
    Issue,
    IssueAffectedResponse,
    IssueDetailResponse,
    IssueSingleResponse,
    IssuesListResponse,
    LoginRequest,
    OfficerAnalyticsResponse,
    PublicStatsResponse,
    RegisterRequest,
    Report,
    ReportCreateResponse,
    ReportPreviewResponse,
    RoleEnum,
    SeverityLabelEnum,
    StatusEnum,
    StatusUpdateRequest,
    UserPublic,
)
from .seed import init_db_and_seed

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp"}
MAX_UPLOAD_BYTES = 2 * 1024 * 1024
MAX_UPLOAD_PHOTOS = 2


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    settings.static_dir.mkdir(parents=True, exist_ok=True)
    init_db_and_seed()
    yield


app = FastAPI(
    title="CivicPulse API",
    version="0.1.0",
    description="Civic problem intelligence API (Kolhapur demo)",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=("*" not in settings.cors_origins),
    allow_methods=["*"],
    allow_headers=["*"],
)

settings.upload_dir.mkdir(parents=True, exist_ok=True)
settings.static_dir.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(settings.upload_dir)), name="uploads")
app.mount("/static", StaticFiles(directory=str(settings.static_dir)), name="static")


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
    messages: list[str] = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", []) if part not in {"body", "query", "path"})
        msg = err.get("msg", "Invalid input")
        messages.append(f"{loc}: {msg}" if loc else msg)
    detail = "; ".join(messages) if messages else "Validation error"
    return JSONResponse(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, content={"detail": detail})


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException) -> JSONResponse:
    detail = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
    return JSONResponse(status_code=exc.status_code, content={"detail": detail})


def _parse_optional_float(raw: str | None, name: str) -> float | None:
    if raw is None or not raw.strip():
        return None
    try:
        return float(raw)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid float for '{name}'") from exc


def _parse_optional_category(raw: str | None) -> CategoryEnum | None:
    if raw is None or not raw.strip():
        return None
    try:
        return CategoryEnum(raw.strip())
    except ValueError as exc:
        valid = ", ".join(c.value for c in CategoryEnum)
        raise HTTPException(status_code=422, detail=f"Invalid category. Must be one of: {valid}") from exc


def _parse_optional_status(raw: str | None) -> StatusEnum | None:
    if raw is None or not raw.strip():
        return None
    try:
        return StatusEnum(raw.strip())
    except ValueError as exc:
        valid = ", ".join(s.value for s in StatusEnum)
        raise HTTPException(status_code=422, detail=f"Invalid status. Must be one of: {valid}") from exc


def _validate_coordinates(lat: float, lng: float) -> None:
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lng <= 180.0):
        raise HTTPException(status_code=422, detail="Invalid coordinates: lat must be [-90, 90] and lng [-180, 180]")


def _load_all_issues_and_reports(conn: sqlite3.Connection) -> tuple[list[Issue], dict[str, list[Report]]]:
    issue_rows = conn.execute("SELECT * FROM issues").fetchall()
    report_rows = conn.execute("SELECT * FROM reports ORDER BY created_at DESC").fetchall()

    issues = [row_to_issue(r) for r in issue_rows]
    reports_by_issue: dict[str, list[Report]] = defaultdict(list)
    for r in report_rows:
        rep = row_to_report(r)
        reports_by_issue[rep.issue_id].append(rep)
    return issues, reports_by_issue


def _fetch_issue_or_404(conn: sqlite3.Connection, issue_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM issues WHERE id = ?", (issue_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail=f"Issue '{issue_id}' not found")
    return row


def _resolution_days(created_at: str, updated_at: str) -> float:
    try:
        start = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
        end = datetime.fromisoformat(updated_at.replace("Z", "+00:00"))
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)
        return max(0.0, (end - start).total_seconds() / 86400.0)
    except ValueError:
        return 0.0


async def _prepare_upload_image(image: UploadFile | None) -> tuple[Path, bytes, str] | None:
    if image is None or not image.filename:
        return None
    ext = Path(image.filename).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        if image.content_type == "image/png":
            ext = ".png"
        elif image.content_type == "image/webp":
            ext = ".webp"
        elif image.content_type == "image/jpeg":
            ext = ".jpg"
        else:
            raise HTTPException(status_code=400, detail="Only JPEG, PNG, and WebP images are supported")

    if image.content_type and image.content_type not in ALLOWED_IMAGE_MIMES:
        raise HTTPException(status_code=400, detail="Only JPEG, PNG, and WebP images are supported")

    content = await image.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Each photo must be 2 MB or smaller.")
    if not content:
        return None

    filename = f"report-{uuid.uuid4()}{ext}"
    dest = settings.upload_dir / filename
    return dest, content, f"/uploads/{filename}"


@app.get("/health", response_model=HealthResponse, tags=["health"])
def health_check() -> HealthResponse:
    with db_session() as conn:
        count = int(conn.execute("SELECT COUNT(*) FROM issues").fetchone()[0])
    return HealthResponse(status="ok", database="connected", seeded_issues=count)


api = APIRouter(prefix="/api")


@api.get("/health", response_model=HealthResponse, tags=["health"])
def api_health_check() -> HealthResponse:
    return health_check()


@api.post("/auth/register", response_model=AuthResponse, status_code=201, tags=["auth"])
def register(payload: RegisterRequest) -> AuthResponse:
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (payload.email,)).fetchone()
        if existing is not None:
            raise HTTPException(status_code=409, detail="An account with this email already exists")

        user_id = f"usr-{uuid.uuid4().hex[:12]}"
        now_iso = utc_now_iso()
        conn.execute(
            """
            INSERT INTO users (id, name, email, role, password_hash, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (user_id, payload.name, payload.email, payload.role.value, hash_password(payload.password), now_iso),
        )
        user = UserPublic(id=user_id, name=payload.name, email=payload.email, role=payload.role)
        token = sign_token(user)
        return AuthResponse(token=token, user=user)


@api.post("/auth/login", response_model=AuthResponse, tags=["auth"])
def login(payload: LoginRequest) -> AuthResponse:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (payload.email,)).fetchone()
        if row is None or not verify_password(payload.password, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password")
        user = row_to_user_public(row)
        token = sign_token(user)
        return AuthResponse(token=token, user=user)


@api.get("/reports/preview", response_model=ReportPreviewResponse, tags=["reports"])
def preview_similar_reports(
    lat: float = Query(...),
    lng: float = Query(...),
    category: str | None = Query(default=None),
    description: str = Query(default=""),
) -> ReportPreviewResponse:
    _validate_coordinates(lat, lng)
    parsed_category = _parse_optional_category(category)

    with db_session() as conn:
        issues, reports_by_issue = _load_all_issues_and_reports(conn)

    matches = find_similar_issues(
        issues=issues,
        reports_by_issue=reports_by_issue,
        lat=lat,
        lng=lng,
        category=parsed_category,
        description=description,
    )
    return ReportPreviewResponse(similar_issues=[m.issue for m in matches])


@api.post("/reports", response_model=ReportCreateResponse, status_code=201, tags=["reports"])
async def create_report(
    description: str = Form(...),
    category: CategoryEnum = Form(...),
    lat: float = Form(...),
    lng: float = Form(...),
    image: list[UploadFile] | None = File(default=None),
    user: UserPublic | None = Depends(get_optional_user),
) -> ReportCreateResponse:
    cleaned_desc = description.strip()
    if len(cleaned_desc) < 5:
        raise HTTPException(status_code=422, detail="Description must be at least 5 characters")
    _validate_coordinates(lat, lng)

    upload_files = [f for f in (image or []) if f is not None and f.filename]
    if len(upload_files) > MAX_UPLOAD_PHOTOS:
        raise HTTPException(status_code=400, detail="You can attach up to 2 photos.")

    prepared_images: list[tuple[Path, bytes, str]] = []
    for f in upload_files:
        prepared = await _prepare_upload_image(f)
        if prepared is not None:
            prepared_images.append(prepared)
    for dest, content, _ in prepared_images:
        dest.write_bytes(content)
    stored_image_paths = [url_path for _, _, url_path in prepared_images]
    stored_image_path = stored_image_paths[0] if stored_image_paths else None
    stored_image_urls_json = json.dumps(stored_image_paths)
    now_iso = utc_now_iso()
    reporter_label = f"{user.name} ({user.role.value})" if user else "Citizen Intake"

    with db_session() as conn:
        issues, reports_by_issue = _load_all_issues_and_reports(conn)
        matches = find_similar_issues(
            issues=issues,
            reports_by_issue=reports_by_issue,
            lat=lat,
            lng=lng,
            category=category,
            description=cleaned_desc,
        )
        top_match = matches[0] if matches else None
        merged = should_merge_report(top_match, category)

        report_id = f"rep-{uuid.uuid4().hex[:12]}"

        if merged and top_match is not None:
            target_issue = top_match.issue
            issue_row = _fetch_issue_or_404(conn, target_issue.id)

            new_report_count = int(issue_row["report_count"]) + 1
            new_affected_count = int(issue_row["affected_count"]) + 1
            new_cover_path = issue_row["cover_image_url"] or stored_image_path
            age_days = compute_age_days(issue_row["created_at"])
            sev_score, sev_label, esc_level = compute_severity_metrics(
                category=category,
                report_count=new_report_count,
                affected_count=new_affected_count,
                age_days=age_days,
                status=StatusEnum(issue_row["status"]),
            )

            conn.execute(
                """
                UPDATE issues
                SET report_count = ?, affected_count = ?, severity_score = ?,
                    severity_label = ?, escalation_level = ?, age_days = ?,
                    updated_at = ?, cover_image_url = ?
                WHERE id = ?
                """,
                (
                    new_report_count,
                    new_affected_count,
                    sev_score,
                    sev_label.value,
                    esc_level,
                    age_days,
                    now_iso,
                    new_cover_path,
                    target_issue.id,
                ),
            )

            conn.execute(
                """
                INSERT INTO reports (id, issue_id, description, category, lat, lng, image_url, image_urls, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report_id,
                    target_issue.id,
                    cleaned_desc,
                    category.value,
                    lat,
                    lng,
                    stored_image_path,
                    stored_image_urls_json,
                    now_iso,
                ),
            )

            conn.execute(
                """
                INSERT INTO timeline_entries (issue_id, status, note, at, by)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    target_issue.id,
                    issue_row["status"],
                    f"Merged duplicate citizen report #{new_report_count} within {round(top_match.distance_meters)}m.",
                    now_iso,
                    "CivicPulse Deduplication Engine",
                ),
            )

            updated_issue = row_to_issue(_fetch_issue_or_404(conn, target_issue.id))
            similar_issues = [m.issue for m in matches if m.issue.id != target_issue.id]
            issue_id = target_issue.id
        else:
            issue_id = f"iss-klp-{uuid.uuid4().hex[:8]}"
            address_hint = resolve_kolhapur_address_hint(lat, lng)
            title = build_issue_title(category, cleaned_desc, address_hint)
            department = CATEGORY_DEFAULT_DEPARTMENT[category]
            sev_score, sev_label, esc_level = compute_severity_metrics(
                category=category,
                report_count=1,
                affected_count=1,
                age_days=0.0,
                status=StatusEnum.open,
            )

            conn.execute(
                """
                INSERT INTO issues (
                    id, title, category, status, lat, lng, address_hint,
                    severity_score, severity_label, report_count, affected_count,
                    department, assigned_to, escalation_level, age_days,
                    created_at, updated_at, cover_image_url
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    issue_id,
                    title,
                    category.value,
                    StatusEnum.open.value,
                    lat,
                    lng,
                    address_hint,
                    sev_score,
                    sev_label.value,
                    1,
                    1,
                    department,
                    None,
                    esc_level,
                    0.0,
                    now_iso,
                    now_iso,
                    stored_image_path,
                ),
            )

            conn.execute(
                """
                INSERT INTO reports (id, issue_id, description, category, lat, lng, image_url, image_urls, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report_id,
                    issue_id,
                    cleaned_desc,
                    category.value,
                    lat,
                    lng,
                    stored_image_path,
                    stored_image_urls_json,
                    now_iso,
                ),
            )

            conn.execute(
                """
                INSERT INTO timeline_entries (issue_id, status, note, at, by)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    issue_id,
                    StatusEnum.open.value,
                    f"Initial citizen report logged at {address_hint}.",
                    now_iso,
                    reporter_label,
                ),
            )

            updated_issue = row_to_issue(_fetch_issue_or_404(conn, issue_id))
            similar_issues = [m.issue for m in matches]

        report_obj = Report(
            id=report_id,
            issue_id=issue_id,
            description=cleaned_desc,
            category=category,
            lat=lat,
            lng=lng,
            image_url=build_public_url(stored_image_path),
            image_urls=[u for u in (build_public_url(p) for p in stored_image_paths) if u],
            created_at=now_iso,
        )

    return ReportCreateResponse(
        report=report_obj,
        issue=updated_issue,
        merged=merged,
        similar_issues=similar_issues,
    )


@api.get("/issues", response_model=IssuesListResponse, tags=["issues"])
def list_issues(
    status_param: str | None = Query(default=None, alias="status"),
    category: str | None = Query(default=None),
    sort: str | None = Query(default="severity"),
    lat: str | None = Query(default=None),
    lng: str | None = Query(default=None),
    radius_km: str | None = Query(default=None),
) -> IssuesListResponse:
    parsed_status = _parse_optional_status(status_param)
    parsed_category = _parse_optional_category(category)
    sort_mode = (sort or "severity").strip() or "severity"
    if sort_mode not in {"severity", "newest", "oldest"}:
        raise HTTPException(status_code=422, detail="Invalid sort. Must be one of: severity, newest, oldest")

    lat_val = _parse_optional_float(lat, "lat")
    lng_val = _parse_optional_float(lng, "lng")
    radius_val = _parse_optional_float(radius_km, "radius_km")
    if lat_val is not None and lng_val is not None:
        _validate_coordinates(lat_val, lng_val)
    if radius_val is not None and radius_val <= 0:
        raise HTTPException(status_code=422, detail="radius_km must be positive")

    with db_session() as conn:
        rows = conn.execute("SELECT * FROM issues").fetchall()

    items = [row_to_issue(r) for r in rows]

    if parsed_status is not None:
        items = [i for i in items if i.status == parsed_status]
    if parsed_category is not None:
        items = [i for i in items if i.category == parsed_category]
    if lat_val is not None and lng_val is not None and radius_val is not None:
        max_meters = radius_val * 1000.0
        items = [
            i
            for i in items
            if haversine_distance_meters(lat_val, lng_val, i.lat, i.lng) <= max_meters
        ]

    if sort_mode == "newest":
        items.sort(key=lambda i: i.created_at, reverse=True)
    elif sort_mode == "oldest":
        items.sort(key=lambda i: i.created_at)
    else:
        items.sort(key=lambda i: (i.severity_score, i.updated_at), reverse=True)

    return IssuesListResponse(items=items, total=len(items))


@api.get("/issues/{issue_id}", response_model=IssueDetailResponse, tags=["issues"])
def get_issue_detail(
    issue_id: str,
    user: UserPublic | None = Depends(get_optional_user),
) -> IssueDetailResponse:
    with db_session() as conn:
        issue_row = _fetch_issue_or_404(conn, issue_id)
        report_rows = conn.execute(
            "SELECT * FROM reports WHERE issue_id = ? ORDER BY created_at DESC",
            (issue_id,),
        ).fetchall()
        timeline_rows = conn.execute(
            "SELECT * FROM timeline_entries WHERE issue_id = ? ORDER BY at ASC, id ASC",
            (issue_id,),
        ).fetchall()
        affected_by_me = False
        if user is not None:
            affected_row = conn.execute(
                "SELECT 1 FROM issue_affected WHERE issue_id = ? AND user_id = ?",
                (issue_id, user.id),
            ).fetchone()
            affected_by_me = affected_row is not None

    return IssueDetailResponse(
        issue=row_to_issue(issue_row),
        reports=[row_to_report(r) for r in report_rows],
        timeline=[row_to_timeline(t) for t in timeline_rows],
        affected_by_me=affected_by_me,
    )


@api.post("/issues/{issue_id}/affected", response_model=IssueAffectedResponse, tags=["issues"])
def confirm_affected(
    issue_id: str,
    user: UserPublic = Depends(require_roles(RoleEnum.citizen, RoleEnum.officer, RoleEnum.admin)),
) -> IssueAffectedResponse:
    now_iso = utc_now_iso()
    with db_session() as conn:
        row = _fetch_issue_or_404(conn, issue_id)
        try:
            conn.execute(
                """
                INSERT INTO issue_affected (issue_id, user_id, created_at)
                VALUES (?, ?, ?)
                """,
                (issue_id, user.id, now_iso),
            )
        except sqlite3.IntegrityError:
            unchanged = Issue(
                id=row["id"],
                title=row["title"],
                category=CategoryEnum(row["category"]),
                status=StatusEnum(row["status"]),
                lat=float(row["lat"]),
                lng=float(row["lng"]),
                address_hint=row["address_hint"],
                severity_score=int(row["severity_score"]),
                severity_label=SeverityLabelEnum(row["severity_label"]),
                report_count=int(row["report_count"]),
                affected_count=int(row["affected_count"]),
                department=row["department"],
                assigned_to=row["assigned_to"],
                escalation_level=int(row["escalation_level"]),
                age_days=float(row["age_days"]),
                created_at=row["created_at"],
                updated_at=row["updated_at"],
                cover_image_url=build_public_url(row["cover_image_url"]),
            )
            return IssueAffectedResponse(issue=unchanged, already_affected=True)

        new_affected = int(row["affected_count"]) + 1
        age_days = compute_age_days(row["created_at"])
        sev_score, sev_label, esc_level = compute_severity_metrics(
            category=CategoryEnum(row["category"]),
            report_count=int(row["report_count"]),
            affected_count=new_affected,
            age_days=age_days,
            status=StatusEnum(row["status"]),
        )
        conn.execute(
            """
            UPDATE issues
            SET affected_count = ?, severity_score = ?, severity_label = ?,
                escalation_level = ?, age_days = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_affected, sev_score, sev_label.value, esc_level, age_days, now_iso, issue_id),
        )
        updated = row_to_issue(_fetch_issue_or_404(conn, issue_id))
    return IssueAffectedResponse(issue=updated, already_affected=False)


@api.patch("/issues/{issue_id}/status", response_model=IssueSingleResponse, tags=["issues"])
def update_issue_status(
    issue_id: str,
    payload: StatusUpdateRequest,
    user: UserPublic = Depends(require_roles(RoleEnum.officer, RoleEnum.admin)),
) -> IssueSingleResponse:
    now_iso = utc_now_iso()
    with db_session() as conn:
        row = _fetch_issue_or_404(conn, issue_id)
        age_days = compute_age_days(row["created_at"])
        sev_score, sev_label, esc_level = compute_severity_metrics(
            category=CategoryEnum(row["category"]),
            report_count=int(row["report_count"]),
            affected_count=int(row["affected_count"]),
            age_days=age_days,
            status=payload.status,
        )
        conn.execute(
            """
            UPDATE issues
            SET status = ?, severity_score = ?, severity_label = ?,
                escalation_level = ?, age_days = ?, updated_at = ?
            WHERE id = ?
            """,
            (payload.status.value, sev_score, sev_label.value, esc_level, age_days, now_iso, issue_id),
        )
        conn.execute(
            """
            INSERT INTO timeline_entries (issue_id, status, note, at, by)
            VALUES (?, ?, ?, ?, ?)
            """,
            (issue_id, payload.status.value, payload.note, now_iso, user.name),
        )
        updated = row_to_issue(_fetch_issue_or_404(conn, issue_id))
    return IssueSingleResponse(issue=updated)


@api.post("/issues/{issue_id}/assign", response_model=IssueSingleResponse, tags=["issues"])
def assign_issue(
    issue_id: str,
    payload: AssignRequest,
    user: UserPublic = Depends(require_roles(RoleEnum.officer, RoleEnum.admin)),
) -> IssueSingleResponse:
    now_iso = utc_now_iso()
    with db_session() as conn:
        row = _fetch_issue_or_404(conn, issue_id)
        current_status = StatusEnum(row["status"])
        next_status = StatusEnum.assigned if current_status == StatusEnum.open else current_status
        assigned_to = payload.assigned_to.strip() if payload.assigned_to and payload.assigned_to.strip() else row["assigned_to"]

        age_days = compute_age_days(row["created_at"])
        sev_score, sev_label, esc_level = compute_severity_metrics(
            category=CategoryEnum(row["category"]),
            report_count=int(row["report_count"]),
            affected_count=int(row["affected_count"]),
            age_days=age_days,
            status=next_status,
        )
        conn.execute(
            """
            UPDATE issues
            SET department = ?, assigned_to = ?, status = ?,
                severity_score = ?, severity_label = ?, escalation_level = ?,
                age_days = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                payload.department,
                assigned_to,
                next_status.value,
                sev_score,
                sev_label.value,
                esc_level,
                age_days,
                now_iso,
                issue_id,
            ),
        )
        assignee_note = f" ({assigned_to})" if assigned_to else ""
        conn.execute(
            """
            INSERT INTO timeline_entries (issue_id, status, note, at, by)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                issue_id,
                next_status.value,
                f"Assigned to {payload.department}{assignee_note}.",
                now_iso,
                user.name,
            ),
        )
        updated = row_to_issue(_fetch_issue_or_404(conn, issue_id))
    return IssueSingleResponse(issue=updated)


@api.get("/stats/public", response_model=PublicStatsResponse, tags=["analytics"])
def get_public_stats() -> PublicStatsResponse:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM issues").fetchall()

    issues = [row_to_issue(r) for r in rows]
    resolved = [i for i in issues if i.status == StatusEnum.resolved]
    open_by_category = {cat.value: 0 for cat in CategoryEnum}
    for issue in issues:
        if issue.status != StatusEnum.resolved:
            open_by_category[issue.category.value] += 1

    if resolved:
        avg_res_days = round(
            sum(_resolution_days(i.created_at, i.updated_at) for i in resolved) / len(resolved),
            1,
        )
    else:
        avg_res_days = 0.0

    return PublicStatsResponse(
        total_issues=len(issues),
        resolved_issues=len(resolved),
        avg_resolution_days=avg_res_days,
        open_by_category=open_by_category,
    )


@api.get("/analytics/officer", response_model=OfficerAnalyticsResponse, tags=["analytics"])
def get_officer_analytics(
    _user: UserPublic = Depends(require_roles(RoleEnum.officer, RoleEnum.admin)),
) -> OfficerAnalyticsResponse:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM issues").fetchall()

    issues = [row_to_issue(r) for r in rows]

    dept_buckets: dict[str, dict[str, list[float] | int]] = defaultdict(
        lambda: {"open": 0, "resolved": 0, "res_days": []}
    )
    for issue in issues:
        bucket = dept_buckets[issue.department]
        if issue.status == StatusEnum.resolved:
            bucket["resolved"] = int(bucket["resolved"]) + 1
            res_list = bucket["res_days"]
            assert isinstance(res_list, list)
            res_list.append(_resolution_days(issue.created_at, issue.updated_at))
        else:
            bucket["open"] = int(bucket["open"]) + 1

    by_department: list[DepartmentAnalyticsItem] = []
    for dept, data in sorted(dept_buckets.items()):
        res_list = data["res_days"]
        assert isinstance(res_list, list)
        avg_days = round(sum(res_list) / len(res_list), 1) if res_list else 0.0
        by_department.append(
            DepartmentAnalyticsItem(
                department=dept,
                open=int(data["open"]),
                resolved=int(data["resolved"]),
                avg_days=avg_days,
            )
        )

    overdue_issues = sorted(
        [
            i
            for i in issues
            if i.status != StatusEnum.resolved and (i.age_days >= 5.0 or i.escalation_level >= 2)
        ],
        key=lambda i: (i.severity_score, i.age_days),
        reverse=True,
    )

    hotspots = compute_hotspots(issues)

    return OfficerAnalyticsResponse(
        by_department=by_department,
        overdue_issues=overdue_issues,
        hotspots=hotspots,
    )


app.include_router(api)
