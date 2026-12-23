"""Private function, run every morning by Vercel Schedules (vercel.json). It has no public address."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "backend"))

from fastapi import FastAPI  # noqa: E402

from app.main import run_weekly, sweep_files  # noqa: E402

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.api_route("/{path:path}", methods=["GET", "POST"])
def weekly(path: str = ""):
    try:
        print("[traker] unused files removed:", sweep_files())
    except Exception as e:  # tidying up must never stop the report
        print(f"[traker] tidying files failed: {type(e).__name__}: {e}")
    out = run_weekly()
    print("[traker] weekly report:", out)
    return {"result": out}
