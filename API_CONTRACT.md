# CivicPulse API Contract (Milestone 0 — Source of Truth)

We are building CivicPulse, a civic problem intelligence web app. Its core idea:
multiple citizen complaints about the same real-world problem are merged into ONE
trackable issue. Follow this API contract EXACTLY. Do not rename fields.

Base URL: `http://localhost:8000/api` (JSON, CORS enabled for `http://localhost:5173`)

Health check (root): `GET /health` -> `{ status, database, seeded_issues }`

## ENUMS

- `category`: `pothole | garbage | streetlight | water_leak | drainage | other`
- `status`: `open | assigned | in_progress | resolved`
- `severity_label`: `low | medium | high | critical`
- `role`: `citizen | officer | admin`

## OBJECTS

### ISSUE object
```json
{
  "id": "string",
  "title": "string",
  "category": "pothole | garbage | streetlight | water_leak | drainage | other",
  "status": "open | assigned | in_progress | resolved",
  "lat": 16.705,
  "lng": 74.243,
  "address_hint": "string",
  "severity_score": 0,
  "severity_label": "low | medium | high | critical",
  "report_count": 1,
  "affected_count": 1,
  "department": "string",
  "assigned_to": "string | null",
  "escalation_level": 0,
  "age_days": 0.0,
  "created_at": "ISO-8601 timestamp",
  "updated_at": "ISO-8601 timestamp",
  "cover_image_url": "string | null"
}
```
- `severity_score`: 0-100
- `escalation_level`: 0-3
- `assigned_to`: nullable
- `cover_image_url`: nullable (absolute URL built from `PUBLIC_BASE_URL`)

### REPORT object
```json
{
  "id": "string",
  "issue_id": "string",
  "description": "string",
  "category": "pothole | garbage | streetlight | water_leak | drainage | other",
  "lat": 16.705,
  "lng": 74.243,
  "image_url": "string | null",
  "created_at": "ISO-8601 timestamp"
}
```
- `image_url`: nullable (absolute URL built from `PUBLIC_BASE_URL`)

## ENDPOINTS

- `POST /auth/register` `{name,email,password}` -> `{token,refresh_token,expires_at,user}` (always assigns `citizen` role; ignores client-sent `role`)
- `POST /auth/login` `{email,password}` -> `{token,refresh_token,expires_at,user}`
- `GET  /auth/me` (Bearer token) -> `{user}`
- `POST /auth/refresh` `{refresh_token}` -> `{token,refresh_token,expires_at,user}`
- `POST /auth/logout` (optional Bearer token) -> `{ok: true}`
- `POST /reports` (multipart: `description`, `category`, `lat`, `lng`, `image` optional; auth optional)
  -> `{ report, issue, merged: boolean, similar_issues: ISSUE[] }`
- `GET  /reports/preview?lat=&lng=&category=&description=`
  -> `{ similar_issues: ISSUE[] }` (no data saved; used for the "already reported?" hint)
- `GET  /issues?status=&category=&sort=severity|newest|oldest&lat=&lng=&radius_km=`
  -> `{ items: ISSUE[], total }`
- `GET  /issues/{id}` -> `{ issue, reports: REPORT[], timeline: [{status,note,at,by}] }`
- `POST /issues/{id}/affected` -> `{ issue }` ("I'm affected too" confirmation)
- `PATCH /issues/{id}/status` `{status,note}` (officer/admin) -> `{ issue }`
- `POST /issues/{id}/assign` `{department,assigned_to?}` (officer/admin) -> `{ issue }`
- `GET  /stats/public` -> `{ total_issues, resolved_issues, avg_resolution_days, open_by_category }`
- `GET  /analytics/officer` (officer/admin) -> `{ by_department:[{department,open,resolved,avg_days}], overdue_issues: ISSUE[], hotspots:[{lat,lng,count}] }`

## ERRORS & DEMO CONTEXT

- Errors: `{ "detail": "message" }` with proper HTTP status codes.
- Demo city: Kolhapur, Maharashtra (center lat `16.705`, lng `74.243`).
