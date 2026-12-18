"""Civic intelligence: deduplication, severity scoring, Kolhapur geocoding, and hotspots."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from datetime import datetime, timezone

from .models import CategoryEnum, HotspotItem, Issue, Report, SeverityLabelEnum, StatusEnum

KOLHAPUR_CENTER = {"lat": 16.705, "lng": 74.243}

CATEGORY_DEFAULT_DEPARTMENT: dict[CategoryEnum, str] = {
    CategoryEnum.pothole: "Public Works",
    CategoryEnum.garbage: "Sanitation",
    CategoryEnum.streetlight: "Electrical",
    CategoryEnum.water_leak: "Water Supply",
    CategoryEnum.drainage: "Stormwater & Drainage",
    CategoryEnum.other: "Civic Operations",
}

KOLHAPUR_LOCALITIES: list[tuple[str, float, float]] = [
    ("Rajarampuri 6th Lane", 16.6968, 74.2442),
    ("Shahupuri 3rd Lane", 16.7042, 74.2385),
    ("Station Road / CBS", 16.7021, 74.2414),
    ("Rankala Lake Chowpatty", 16.6915, 74.2128),
    ("Mahalaxmi Temple East Gate", 16.6948, 74.2229),
    ("Tarabai Park Avenue", 16.7124, 74.2465),
    ("Nagala Park Collector Road", 16.7162, 74.2361),
    ("Shivaji University Road", 16.6789, 74.2535),
    ("Kasba Bawada Main Road", 16.7275, 74.2448),
    ("Bindu Chowk", 16.6989, 74.2271),
    ("Kalamba Lake Road", 16.6695, 74.2255),
    ("Ruikar Colony", 16.7085, 74.2562),
    ("Udyam Nagar", 16.6922, 74.2478),
    ("Laxmipuri Market", 16.7005, 74.2328),
    ("Mangalwar Peth", 16.6935, 74.2295),
    ("New Palace Road", 16.7192, 74.2314),
]

STOP_WORDS = {
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "near",
    "road",
    "street",
    "area",
    "very",
    "there",
    "have",
    "been",
    "since",
    "into",
    "onto",
    "also",
    "please",
    "issue",
    "problem",
    "kolhapur",
}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def haversine_distance_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius = 6371000.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2
    )
    return earth_radius * 2 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def resolve_kolhapur_address_hint(lat: float, lng: float) -> str:
    best_name = KOLHAPUR_LOCALITIES[0][0]
    best_dist = float("inf")
    for name, loc_lat, loc_lng in KOLHAPUR_LOCALITIES:
        dist = haversine_distance_meters(lat, lng, loc_lat, loc_lng)
        if dist < best_dist:
            best_dist = dist
            best_name = name
    if best_dist < 120:
        return f"{best_name}, Kolhapur"
    return f"Near {best_name}, Kolhapur"


def _tokenize(text: str) -> set[str]:
    words = re.sub(r"[^a-z0-9\s]", " ", text.lower()).split()
    return {w for w in words if len(w) >= 3 and w not in STOP_WORDS}


def compute_text_similarity(a: str, b: str) -> float:
    tokens_a = _tokenize(a)
    tokens_b = _tokenize(b)
    if not tokens_a or not tokens_b:
        return 0.0
    intersection = len(tokens_a & tokens_b)
    union = len(tokens_a | tokens_b)
    return intersection / union if union else 0.0


def compute_age_days(created_at_iso: str, now_dt: datetime | None = None) -> float:
    try:
        normalized = created_at_iso.replace("Z", "+00:00")
        created_dt = datetime.fromisoformat(normalized)
        if created_dt.tzinfo is None:
            created_dt = created_dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return 0.0
    now = now_dt or datetime.now(timezone.utc)
    diff_days = (now - created_dt).total_seconds() / 86400.0
    return max(0.0, round(diff_days, 1))


def compute_severity_metrics(
    category: CategoryEnum,
    report_count: int,
    affected_count: int,
    age_days: float,
    status: StatusEnum,
) -> tuple[int, SeverityLabelEnum, int]:
    base_by_category: dict[CategoryEnum, int] = {
        CategoryEnum.water_leak: 35,
        CategoryEnum.drainage: 32,
        CategoryEnum.pothole: 30,
        CategoryEnum.streetlight: 24,
        CategoryEnum.garbage: 22,
        CategoryEnum.other: 20,
    }
    base = base_by_category.get(category, 20)
    report_boost = min(35.0, report_count * 7.0)
    affected_boost = min(20.0, affected_count * 1.5)
    age_boost = min(15.0, age_days * 1.5)

    severity_score = max(0, min(100, round(base + report_boost + affected_boost + age_boost)))

    if severity_score >= 80:
        severity_label = SeverityLabelEnum.critical
    elif severity_score >= 60:
        severity_label = SeverityLabelEnum.high
    elif severity_score >= 35:
        severity_label = SeverityLabelEnum.medium
    else:
        severity_label = SeverityLabelEnum.low

    escalation_level = 0
    if status != StatusEnum.resolved:
        if severity_score >= 85 or age_days >= 12 or report_count >= 8:
            escalation_level = 3
        elif severity_score >= 70 or age_days >= 7 or report_count >= 5:
            escalation_level = 2
        elif severity_score >= 50 or age_days >= 4:
            escalation_level = 1

    return severity_score, severity_label, escalation_level


def build_issue_title(category: CategoryEnum, description: str, address_hint: str) -> str:
    category_label = {
        CategoryEnum.pothole: "Road Surface / Pothole",
        CategoryEnum.garbage: "Waste & Sanitation",
        CategoryEnum.streetlight: "Streetlight Outage",
        CategoryEnum.water_leak: "Water Pipe Leakage",
        CategoryEnum.drainage: "Drainage Blockage",
        CategoryEnum.other: "Civic Infrastructure",
    }
    trimmed = re.sub(r"\s+", " ", description.strip())
    first_clause = re.split(r"[.!?\n]", trimmed)[0].strip()
    short_locality = address_hint.replace(", Kolhapur", "")
    if 12 <= len(first_clause) <= 58:
        capitalized = first_clause[0].upper() + first_clause[1:]
        return f"{capitalized} ({short_locality})"
    return f"{category_label[category]} at {short_locality}"


@dataclass
class SimilarIssueMatch:
    issue: Issue
    distance_meters: float
    text_similarity: float
    match_score: float


def find_similar_issues(
    issues: list[Issue],
    reports_by_issue: dict[str, list[Report]],
    lat: float,
    lng: float,
    category: CategoryEnum | None = None,
    description: str = "",
    max_distance_meters: float = 650.0,
    include_resolved: bool = False,
) -> list[SimilarIssueMatch]:
    matches: list[SimilarIssueMatch] = []
    for issue in issues:
        if not include_resolved and issue.status == StatusEnum.resolved:
            continue
        distance_meters = haversine_distance_meters(lat, lng, issue.lat, issue.lng)
        if distance_meters > max_distance_meters:
            continue

        category_match = category is None or issue.category == category
        if category is not None and not category_match and distance_meters > 180:
            continue

        issue_reports = reports_by_issue.get(issue.id, [])
        combined_text = " ".join(
            [issue.title, issue.address_hint, *(r.description for r in issue_reports)]
        )
        text_similarity = (
            compute_text_similarity(description, combined_text) if description.strip() else 0.0
        )

        spatial_score = max(0.0, 1.0 - distance_meters / max_distance_meters)
        cat_bonus = 0.4 if category_match else 0.0
        match_score = spatial_score * 0.55 + text_similarity * 0.35 + cat_bonus

        matches.append(
            SimilarIssueMatch(
                issue=issue,
                distance_meters=distance_meters,
                text_similarity=text_similarity,
                match_score=match_score,
            )
        )

    matches.sort(key=lambda m: m.match_score, reverse=True)
    return matches[:5]


def should_merge_report(candidate: SimilarIssueMatch | None, category: CategoryEnum) -> bool:
    if candidate is None:
        return False
    if candidate.issue.status == StatusEnum.resolved:
        return False
    if candidate.issue.category != category:
        return False
    if candidate.distance_meters <= 250:
        return True
    if candidate.distance_meters <= 420 and candidate.text_similarity >= 0.2:
        return True
    return False


def compute_hotspots(issues: list[Issue]) -> list[HotspotItem]:
    active = [i for i in issues if i.status != StatusEnum.resolved]
    clusters: list[dict[str, float | int]] = []

    for issue in active:
        assigned = False
        for c in clusters:
            center_lat = c["lat_sum"] / c["items"]
            center_lng = c["lng_sum"] / c["items"]
            if haversine_distance_meters(issue.lat, issue.lng, center_lat, center_lng) <= 450:
                c["lat_sum"] += issue.lat
                c["lng_sum"] += issue.lng
                c["items"] += 1
                c["count"] += issue.report_count
                assigned = True
                break
        if not assigned:
            clusters.append(
                {
                    "lat_sum": issue.lat,
                    "lng_sum": issue.lng,
                    "items": 1,
                    "count": issue.report_count,
                }
            )

    result = [
        HotspotItem(
            lat=round(c["lat_sum"] / c["items"], 4),
            lng=round(c["lng_sum"] / c["items"], 4),
            count=int(c["count"]),
        )
        for c in clusters
    ]
    result.sort(key=lambda h: h.count, reverse=True)
    return result[:8]
