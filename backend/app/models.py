"""Pydantic schemas and enums strictly matching API_CONTRACT.md."""

from __future__ import annotations

import re
from enum import Enum
from typing import Literal
from pydantic import BaseModel, Field, field_validator


class CategoryEnum(str, Enum):
    pothole = "pothole"
    garbage = "garbage"
    streetlight = "streetlight"
    water_leak = "water_leak"
    drainage = "drainage"
    other = "other"


class StatusEnum(str, Enum):
    open = "open"
    assigned = "assigned"
    in_progress = "in_progress"
    resolved = "resolved"


class SeverityLabelEnum(str, Enum):
    low = "low"
    medium = "medium"
    high = "high"
    critical = "critical"


class RoleEnum(str, Enum):
    citizen = "citizen"
    officer = "officer"
    admin = "admin"


EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class UserPublic(BaseModel):
    id: str
    name: str
    email: str
    role: RoleEnum


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    email: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=6, max_length=128)
    role: RoleEnum = RoleEnum.citizen

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Name cannot be empty")
        return cleaned

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not EMAIL_RE.match(cleaned):
            raise ValueError("Invalid email address")
        return cleaned


class LoginRequest(BaseModel):
    email: str
    password: str = Field(..., min_length=1)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()


class AuthResponse(BaseModel):
    token: str
    user: UserPublic


class Issue(BaseModel):
    id: str
    title: str
    category: CategoryEnum
    status: StatusEnum
    lat: float
    lng: float
    address_hint: str
    severity_score: int = Field(..., ge=0, le=100)
    severity_label: SeverityLabelEnum
    report_count: int = Field(..., ge=0)
    affected_count: int = Field(..., ge=0)
    department: str
    assigned_to: str | None = None
    escalation_level: int = Field(..., ge=0, le=3)
    age_days: float = Field(..., ge=0.0)
    created_at: str
    updated_at: str
    cover_image_url: str | None = None


class Report(BaseModel):
    id: str
    issue_id: str
    description: str
    category: CategoryEnum
    lat: float
    lng: float
    image_url: str | None = None
    image_urls: list[str] = Field(default_factory=list)
    created_at: str


class TimelineEntry(BaseModel):
    status: StatusEnum
    note: str
    at: str
    by: str


class ReportCreateResponse(BaseModel):
    report: Report
    issue: Issue
    merged: bool
    similar_issues: list[Issue]


class ReportPreviewResponse(BaseModel):
    similar_issues: list[Issue]


class IssuesListResponse(BaseModel):
    items: list[Issue]
    total: int


class IssueDetailResponse(BaseModel):
    issue: Issue
    reports: list[Report]
    timeline: list[TimelineEntry]
    affected_by_me: bool = False


class IssueSingleResponse(BaseModel):
    issue: Issue


class IssueAffectedResponse(BaseModel):
    issue: Issue
    already_affected: bool


class StatusUpdateRequest(BaseModel):
    status: StatusEnum
    note: str = Field(..., min_length=1, max_length=1000)

    @field_validator("note")
    @classmethod
    def clean_note(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Status note cannot be empty")
        return cleaned


class AssignRequest(BaseModel):
    department: str = Field(..., min_length=1, max_length=120)
    assigned_to: str | None = Field(default=None, max_length=120)

    @field_validator("department")
    @classmethod
    def clean_department(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Department cannot be empty")
        return cleaned


class PublicStatsResponse(BaseModel):
    total_issues: int
    resolved_issues: int
    avg_resolution_days: float
    open_by_category: dict[str, int]


class DepartmentAnalyticsItem(BaseModel):
    department: str
    open: int
    resolved: int
    avg_days: float


class HotspotItem(BaseModel):
    lat: float
    lng: float
    count: int


class OfficerAnalyticsResponse(BaseModel):
    by_department: list[DepartmentAnalyticsItem]
    overdue_issues: list[Issue]
    hotspots: list[HotspotItem]


class HealthResponse(BaseModel):
    status: Literal["ok"]
    database: str
    seeded_issues: int
