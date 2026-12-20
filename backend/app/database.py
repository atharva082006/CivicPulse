"""SQLite database schema, helpers, and startup auto-seeding."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from typing import Iterator

from .config import build_public_url, settings
from .intelligence import compute_age_days, compute_severity_metrics
from .models import CategoryEnum, Issue, Report, RoleEnum, StatusEnum, TimelineEntry, UserPublic


def get_connection() -> sqlite3.Connection:
    settings.database_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(settings.database_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def create_tables(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            role TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS issues (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            status TEXT NOT NULL,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            address_hint TEXT NOT NULL,
            severity_score INTEGER NOT NULL,
            severity_label TEXT NOT NULL,
            report_count INTEGER NOT NULL,
            affected_count INTEGER NOT NULL,
            department TEXT NOT NULL,
            assigned_to TEXT,
            escalation_level INTEGER NOT NULL,
            age_days REAL NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            cover_image_url TEXT
        );

        CREATE TABLE IF NOT EXISTS reports (
            id TEXT PRIMARY KEY,
            issue_id TEXT NOT NULL,
            description TEXT NOT NULL,
            category TEXT NOT NULL,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            image_url TEXT,
            image_urls TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS timeline_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            issue_id TEXT NOT NULL,
            status TEXT NOT NULL,
            note TEXT NOT NULL,
            at TEXT NOT NULL,
            by TEXT NOT NULL,
            FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS issue_affected (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            issue_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(issue_id, user_id),
            FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_issues_status ON issues(status);
        CREATE INDEX IF NOT EXISTS idx_issues_category ON issues(category);
        CREATE INDEX IF NOT EXISTS idx_reports_issue_id ON reports(issue_id);
        CREATE INDEX IF NOT EXISTS idx_timeline_issue_id ON timeline_entries(issue_id);
        CREATE INDEX IF NOT EXISTS idx_issue_affected_issue_user ON issue_affected(issue_id, user_id);
        """
    )
    cols = {
        r["name"]
        for r in conn.execute("PRAGMA table_info(reports)").fetchall()
    }
    if "image_urls" not in cols:
        conn.execute("ALTER TABLE reports ADD COLUMN image_urls TEXT;")


def row_to_issue(row: sqlite3.Row) -> Issue:
    category = CategoryEnum(row["category"])
    status = StatusEnum(row["status"])
    age_days = compute_age_days(row["created_at"])
    severity_score, severity_label, escalation_level = compute_severity_metrics(
        category=category,
        report_count=int(row["report_count"]),
        affected_count=int(row["affected_count"]),
        age_days=age_days,
        status=status,
    )
    return Issue(
        id=row["id"],
        title=row["title"],
        category=category,
        status=status,
        lat=float(row["lat"]),
        lng=float(row["lng"]),
        address_hint=row["address_hint"],
        severity_score=severity_score,
        severity_label=severity_label,
        report_count=int(row["report_count"]),
        affected_count=int(row["affected_count"]),
        department=row["department"],
        assigned_to=row["assigned_to"],
        escalation_level=escalation_level,
        age_days=age_days,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        cover_image_url=build_public_url(row["cover_image_url"]),
    )


def row_to_report(row: sqlite3.Row) -> Report:
    raw_urls = row["image_urls"] if "image_urls" in row.keys() else None
    image_urls: list[str] = []
    if raw_urls:
        try:
            parsed = json.loads(raw_urls)
            if isinstance(parsed, list):
                image_urls = [
                    u for u in (build_public_url(str(item)) for item in parsed) if u
                ]
        except (ValueError, TypeError):
            image_urls = []
    primary_url = build_public_url(row["image_url"])
    if not image_urls and primary_url:
        image_urls = [primary_url]
    return Report(
        id=row["id"],
        issue_id=row["issue_id"],
        description=row["description"],
        category=CategoryEnum(row["category"]),
        lat=float(row["lat"]),
        lng=float(row["lng"]),
        image_url=primary_url,
        image_urls=image_urls,
        created_at=row["created_at"],
    )


def row_to_timeline(row: sqlite3.Row) -> TimelineEntry:
    return TimelineEntry(
        status=StatusEnum(row["status"]),
        note=row["note"],
        at=row["at"],
        by=row["by"],
    )


def row_to_user_public(row: sqlite3.Row) -> UserPublic:
    return UserPublic(
        id=row["id"],
        name=row["name"],
        email=row["email"],
        role=RoleEnum(row["role"]),
    )
