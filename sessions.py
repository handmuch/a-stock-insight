"""Shanghai dates. The browser reads the same exchange closure ranges."""

from datetime import date, timedelta
import json
from pathlib import Path

CLOSURES = json.loads((Path(__file__).parent / "data" / "closures.json").read_text())


def is_session(day: date) -> bool:
    # For unpublished years allow weekday polling, never infer extra closures
    # from missing bars. Grading also requires both observed index dates.
    mmdd = day.strftime("%m%d")
    return day.weekday() < 5 and not any(
        start <= mmdd <= end for start, end in CLOSURES.get(str(day.year), [])
    )


def next_session(day: str) -> str:
    candidate = date.fromisoformat(day) + timedelta(days=1)
    while not is_session(candidate):
        candidate += timedelta(days=1)
    return candidate.isoformat()
