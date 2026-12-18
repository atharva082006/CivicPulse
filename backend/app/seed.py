"""Initial Kolhapur demo data seeding for empty databases."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import sqlite3

from .auth import hash_password
from .config import settings
from .database import create_tables, db_session
from .intelligence import CATEGORY_DEFAULT_DEPARTMENT, compute_age_days, compute_severity_metrics
from .models import CategoryEnum, RoleEnum, StatusEnum


def _days_ago_iso(days: float) -> str:
    dt = datetime.now(timezone.utc) - timedelta(days=days)
    return dt.isoformat().replace("+00:00", "Z")


SEED_ISSUES = [
    {
        "id": "iss-klp-101",
        "title": "Deep crater pothole near Rajarampuri 6th Lane junction",
        "category": CategoryEnum.pothole,
        "status": StatusEnum.open,
        "lat": 16.6968,
        "lng": 74.2442,
        "address_hint": "Rajarampuri 6th Lane, Kolhapur",
        "affected_count": 19,
        "assigned_to": None,
        "days_ago": 8.5,
        "updated_days_ago": 0.4,
        "cover_image_url": "/static/seed/issue_pothole_road_1797575999571.jpg",
        "descriptions": [
            "Wide broken asphalt crater right in the middle lane near 6th Lane bus stop causing two-wheelers to swerve.",
            "Rainwater keeps filling the pothole at Rajarampuri 6th Lane corner, impossible to judge depth at night.",
            "Multiple auto-rickshaws bottomed out at the 6th Lane junction crater this morning.",
            "Broken tar edges spreading across the lane outside the grocery row on Rajarampuri 6th Lane.",
            "Severe road cavity near bus sign; urgently needs resurfacing before evening traffic.",
        ],
        "timeline": [
            ("open", "Initial citizen report logged at Rajarampuri 6th Lane.", 8.5, "Citizen Intake"),
            (
                "open",
                "Merged 4 duplicate complaints within 180m; severity escalated to critical.",
                0.4,
                "CivicPulse Deduplication Engine",
            ),
        ],
    },
    {
        "id": "iss-klp-102",
        "title": "Burst water supply main pooling across Shahupuri 3rd Lane",
        "category": CategoryEnum.water_leak,
        "status": StatusEnum.in_progress,
        "lat": 16.7042,
        "lng": 74.2385,
        "address_hint": "Shahupuri 3rd Lane, Kolhapur",
        "affected_count": 22,
        "assigned_to": "R. Deshmukh (Water Works)",
        "days_ago": 4.2,
        "updated_days_ago": 0.2,
        "cover_image_url": "/static/seed/issue_water_leak_1797576001605.jpg",
        "descriptions": [
            "Pressurized pipe joint leaking clean drinking water onto the intersection near Shahupuri 3rd Lane.",
            "Continuous water gushing from roadside valve chamber flooding half the road near bank corner.",
            "Morning water pressure dropped in nearby buildings while valve continues overflowing into street.",
            "Muddy puddles forming across Shahupuri crossroad due to broken municipal supply pipe.",
        ],
        "timeline": [
            ("open", "Reported pressurized supply main leak at Shahupuri 3rd Lane.", 4.2, "Citizen Intake"),
            ("assigned", "Dispatched to Water Supply emergency valve crew.", 2.1, "Municipal Control Desk"),
            (
                "in_progress",
                "Valve isolation underway; excavation scheduled for flange replacement.",
                0.2,
                "R. Deshmukh",
            ),
        ],
    },
    {
        "id": "iss-klp-103",
        "title": "Overflowing municipal waste bin near Rankala Lake Chowpatty",
        "category": CategoryEnum.garbage,
        "status": StatusEnum.assigned,
        "lat": 16.6915,
        "lng": 74.2128,
        "address_hint": "Rankala Lake Chowpatty, Kolhapur",
        "affected_count": 14,
        "assigned_to": "Ward 14 Sanitation Squad",
        "days_ago": 3.6,
        "updated_days_ago": 0.8,
        "cover_image_url": "/static/seed/issue_garbage_overflow_1797576001459.jpg",
        "descriptions": [
            "Blue municipal dumpster overflowing onto footpath near Rankala evening food stalls.",
            "Stray cattle scattering plastic waste from unemptied bin beside brick wall near Rankala.",
            "Foul odor along Rankala walkway because waste container has not been cleared in three days.",
            "Garbage spilling onto carriageway near Rankala gate.",
        ],
        "timeline": [
            ("open", "Reported overflowing container at Rankala Lake Chowpatty.", 3.6, "Citizen Intake"),
            ("assigned", "Assigned to Sanitation Ward 14 morning compactor route.", 0.8, "Sanitation Supervisor"),
        ],
    },
    {
        "id": "iss-klp-104",
        "title": "Clogged roadside storm drain grate outside CBS Bus Stand",
        "category": CategoryEnum.drainage,
        "status": StatusEnum.open,
        "lat": 16.7021,
        "lng": 74.2414,
        "address_hint": "Station Road / CBS, Kolhapur",
        "affected_count": 11,
        "assigned_to": None,
        "days_ago": 6.1,
        "updated_days_ago": 1.0,
        "cover_image_url": "/static/seed/issue_drainage_clog_1797576001646.jpg",
        "descriptions": [
            "Stormwater grate completely blocked with wet leaves and plastic cups outside CBS Station Road.",
            "Stagnant water backing up along Station Road curb blocking pedestrian crossing.",
            "Drain chamber choked near tea stall; water pools onto asphalt every afternoon.",
        ],
        "timeline": [
            ("open", "Drainage blockage logged at Station Road / CBS.", 6.1, "Citizen Intake"),
        ],
    },
    {
        "id": "iss-klp-105",
        "title": "Streetlight stretch outage along Tarabai Park Avenue",
        "category": CategoryEnum.streetlight,
        "status": StatusEnum.assigned,
        "lat": 16.7124,
        "lng": 74.2465,
        "address_hint": "Tarabai Park Avenue, Kolhapur",
        "affected_count": 9,
        "assigned_to": "M. Kulkarni (Electrical)",
        "days_ago": 4.8,
        "updated_days_ago": 1.2,
        "cover_image_url": None,
        "descriptions": [
            "Four consecutive LED street poles dark between Tarabai Park garden and main crossroad.",
            "Evening pedestrians struggling due to zero street illumination near Tarabai Park circle.",
            "Feeder pillar tripping every dusk along Tarabai Park Avenue.",
        ],
        "timeline": [
            ("open", "Reported multi-pole streetlight outage in Tarabai Park.", 4.8, "Citizen Intake"),
            ("assigned", "Assigned to Electrical Zone-B bucket van team.", 1.2, "Electrical Control"),
        ],
    },
    {
        "id": "iss-klp-106",
        "title": "Overflowing drain manhole at Ruikar Colony crossroad",
        "category": CategoryEnum.drainage,
        "status": StatusEnum.open,
        "lat": 16.7085,
        "lng": 74.2562,
        "address_hint": "Ruikar Colony, Kolhapur",
        "affected_count": 16,
        "assigned_to": None,
        "days_ago": 9.0,
        "updated_days_ago": 0.5,
        "cover_image_url": None,
        "descriptions": [
            "Main drainage manhole overflowing across Ruikar Colony entrance lane.",
            "Wastewater flowing near residential compound walls in Ruikar Colony.",
            "Severe foul smell and mosquitoes near blocked Ruikar Colony culvert.",
            "Manhole cover displaced slightly while sewage backs up into side gutter.",
        ],
        "timeline": [
            ("open", "Logged overflowing manhole at Ruikar Colony.", 9.0, "Citizen Intake"),
        ],
    },
    {
        "id": "iss-klp-107",
        "title": "Choked drainage channel near Mahalaxmi Temple East Gate",
        "category": CategoryEnum.drainage,
        "status": StatusEnum.in_progress,
        "lat": 16.6948,
        "lng": 74.2229,
        "address_hint": "Mahalaxmi Temple East Gate, Kolhapur",
        "affected_count": 8,
        "assigned_to": "Jetting Unit 2",
        "days_ago": 5.3,
        "updated_days_ago": 0.3,
        "cover_image_url": None,
        "descriptions": [
            "Stone side-gutter blocked near Mahadwar Road east approach.",
            "Pilgrim footpath getting splashed due to backed up drain grate.",
        ],
        "timeline": [
            ("open", "Reported choked gutter near Mahalaxmi East Gate.", 5.3, "Citizen Intake"),
            ("assigned", "Assigned to Old City Drainage Jetting Unit 2.", 2.0, "Ward Officer"),
            ("in_progress", "Desilting and high-pressure jetting currently active on site.", 0.3, "Jetting Unit 2"),
        ],
    },
    {
        "id": "iss-klp-108",
        "title": "Uncollected waste pile near Kasba Bawada market lane",
        "category": CategoryEnum.garbage,
        "status": StatusEnum.open,
        "lat": 16.7275,
        "lng": 74.2448,
        "address_hint": "Kasba Bawada Main Road, Kolhapur",
        "affected_count": 12,
        "assigned_to": None,
        "days_ago": 7.4,
        "updated_days_ago": 1.5,
        "cover_image_url": None,
        "descriptions": [
            "Mixed household and vegetable market waste dumped near Kasba Bawada turn.",
            "Collection tipper skipped Kasba Bawada lane 3 for four days.",
            "Organic waste rotting along road shoulder near school bus stop.",
        ],
        "timeline": [
            ("open", "Reported accumulated waste pile at Kasba Bawada Main Road.", 7.4, "Citizen Intake"),
        ],
    },
    {
        "id": "iss-klp-109",
        "title": "Broken asphalt edge near Nagala Park Collector Road",
        "category": CategoryEnum.pothole,
        "status": StatusEnum.open,
        "lat": 16.7162,
        "lng": 74.2361,
        "address_hint": "Nagala Park Collector Road, Kolhapur",
        "affected_count": 5,
        "assigned_to": None,
        "days_ago": 3.1,
        "updated_days_ago": 1.8,
        "cover_image_url": None,
        "descriptions": [
            "Sunken trench cut after cable work never patched properly near Collector Office.",
            "Loose gravel and pothole right before the speed breaker in Nagala Park.",
        ],
        "timeline": [
            ("open", "Reported unpatched trench pothole in Nagala Park.", 3.1, "Citizen Intake"),
        ],
    },
    {
        "id": "iss-klp-110",
        "title": "Streetlight pole outage near Shivaji University Gate",
        "category": CategoryEnum.streetlight,
        "status": StatusEnum.resolved,
        "lat": 16.6789,
        "lng": 74.2535,
        "address_hint": "Shivaji University Road, Kolhapur",
        "affected_count": 7,
        "assigned_to": "S. Patil (Electrical)",
        "days_ago": 10.0,
        "updated_days_ago": 6.0,
        "cover_image_url": None,
        "descriptions": [
            "Three streetlights off outside Shivaji University main gate pedestrian crossing.",
            "Dark stretch near bus shelter after 7 PM.",
        ],
        "timeline": [
            ("open", "Reported streetlight outage at Shivaji University Gate.", 10.0, "Citizen Intake"),
            ("assigned", "Assigned to South Zone Electrical crew.", 8.5, "Control Room"),
            ("in_progress", "Replaced damaged underground relay fuse and LED driver.", 7.0, "S. Patil"),
            ("resolved", "Verified all 3 poles operational during night inspection.", 6.0, "S. Patil"),
        ],
    },
    {
        "id": "iss-klp-111",
        "title": "Low-pressure pipe seepage near Bindu Chowk corner",
        "category": CategoryEnum.water_leak,
        "status": StatusEnum.resolved,
        "lat": 16.6989,
        "lng": 74.2271,
        "address_hint": "Bindu Chowk, Kolhapur",
        "affected_count": 6,
        "assigned_to": "V. Jadhav (Water Supply)",
        "days_ago": 12.0,
        "updated_days_ago": 9.0,
        "cover_image_url": None,
        "descriptions": [
            "Continuous seepage emerging from stone pavement joint at Bindu Chowk.",
            "Slippery moss forming around leaking service line.",
        ],
        "timeline": [
            ("open", "Reported pipe seepage at Bindu Chowk.", 12.0, "Citizen Intake"),
            ("assigned", "Assigned to Central Ward Water Maintenance.", 11.0, "Control Room"),
            ("resolved", "Replaced corroded service ferrule and patched road surface.", 9.0, "V. Jadhav"),
        ],
    },
    {
        "id": "iss-klp-112",
        "title": "Road shoulder erosion along Kalamba Lake Road",
        "category": CategoryEnum.pothole,
        "status": StatusEnum.open,
        "lat": 16.6695,
        "lng": 74.2255,
        "address_hint": "Kalamba Lake Road, Kolhapur",
        "affected_count": 4,
        "assigned_to": None,
        "days_ago": 2.0,
        "updated_days_ago": 2.0,
        "cover_image_url": None,
        "descriptions": [
            "Road shoulder crumbling near Kalamba Lake bund curve, dangerous for cyclists.",
        ],
        "timeline": [
            ("open", "Initial report submitted for Kalamba Lake Road.", 2.0, "Citizen Intake"),
        ],
    },
]


def _seed_demo_users(conn: sqlite3.Connection) -> None:
    count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    if count > 0:
        return

    now_iso = _days_ago_iso(0)
    demo_users = [
        ("usr-demo-citizen", "Aarav Deshpande", "citizen@civicpulse.in", RoleEnum.citizen.value, "demo1234"),
        ("usr-demo-officer", "Priya Kulkarni", "officer@civicpulse.in", RoleEnum.officer.value, "demo1234"),
        ("usr-demo-admin", "Municipal Admin", "admin@civicpulse.in", RoleEnum.admin.value, "demo1234"),
    ]
    for user_id, name, email, role, raw_pw in demo_users:
        conn.execute(
            """
            INSERT INTO users (id, name, email, role, password_hash, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (user_id, name, email, role, hash_password(raw_pw), now_iso),
        )


def _seed_issues_if_empty(conn: sqlite3.Connection) -> int:
    existing_count = int(conn.execute("SELECT COUNT(*) FROM issues").fetchone()[0])
    if existing_count > 0:
        return existing_count

    for spec in SEED_ISSUES:
        created_at = _days_ago_iso(spec["days_ago"])
        updated_at = _days_ago_iso(spec["updated_days_ago"])
        descriptions: list[str] = spec["descriptions"]
        report_count = len(descriptions)
        age_days = compute_age_days(created_at)
        category: CategoryEnum = spec["category"]
        status: StatusEnum = spec["status"]

        severity_score, severity_label, escalation_level = compute_severity_metrics(
            category=category,
            report_count=report_count,
            affected_count=spec["affected_count"],
            age_days=age_days,
            status=status,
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
                spec["id"],
                spec["title"],
                category.value,
                status.value,
                spec["lat"],
                spec["lng"],
                spec["address_hint"],
                severity_score,
                severity_label.value,
                report_count,
                spec["affected_count"],
                CATEGORY_DEFAULT_DEPARTMENT[category],
                spec["assigned_to"],
                escalation_level,
                age_days,
                created_at,
                updated_at,
                spec["cover_image_url"],
            ),
        )

        for idx, desc in enumerate(descriptions):
            jitter_lat = (idx - 1) * 0.00018
            jitter_lng = (1 if idx % 2 == 0 else -1) * 0.00015
            rep_days_ago = max(0.2, spec["days_ago"] - idx * 1.1)
            conn.execute(
                """
                INSERT INTO reports (id, issue_id, description, category, lat, lng, image_url, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"rep-{spec['id']}-{idx + 1}",
                    spec["id"],
                    desc,
                    category.value,
                    round(spec["lat"] + jitter_lat, 5),
                    round(spec["lng"] + jitter_lng, 5),
                    spec["cover_image_url"] if idx == 0 else None,
                    _days_ago_iso(rep_days_ago),
                ),
            )

        for tl_status, tl_note, tl_days_ago, tl_by in spec["timeline"]:
            conn.execute(
                """
                INSERT INTO timeline_entries (issue_id, status, note, at, by)
                VALUES (?, ?, ?, ?, ?)
                """,
                (spec["id"], tl_status, tl_note, _days_ago_iso(tl_days_ago), tl_by),
            )

    return len(SEED_ISSUES)


def init_db_and_seed() -> int:
    """Create database schema and seed initial data if empty. Returns issue count."""
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    with db_session() as conn:
        create_tables(conn)
        _seed_demo_users(conn)
        return _seed_issues_if_empty(conn)
