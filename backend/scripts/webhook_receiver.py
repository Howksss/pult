import hashlib
import hmac
import json
import os
import time
from typing import Annotated

from fastapi import FastAPI, Header, Request, Response

SECRET = os.environ.get("PULT_WEBHOOK_SECRET", "")
MAX_AGE_SEC = 300

app = FastAPI(title="Pult webhook receiver")
seen: set[int] = set()


def valid(timestamp: str, body: bytes, signature: str) -> bool:
    expected = hmac.new(SECRET.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(f"sha256={expected}", signature)


@app.post("/hook")
async def hook(
    request: Request,
    x_pult_timestamp: Annotated[str, Header()] = "0",
    x_pult_signature: Annotated[str, Header()] = "",
) -> Response:
    body = await request.body()
    if not valid(x_pult_timestamp, body, x_pult_signature):
        print("  401 bad signature", flush=True)
        return Response("bad signature", status_code=401)
    if abs(time.time() - int(x_pult_timestamp)) > MAX_AGE_SEC:
        print("  401 too old", flush=True)
        return Response("too old", status_code=401)
    event = json.loads(body)
    if event["id"] in seen:
        print(f"  event {event['id']} already handled, skipped", flush=True)
        return Response("duplicate")
    seen.add(event["id"])
    task = event["task"]
    change = event["change"]
    source = change["from_status"] or "—"
    print(
        f"event {event['id']}: task #{task['id']} {source} -> {change['to_status']}"
        f" by {change['actor']['full_name']}"
        + (f", comment: {change['comment']}" if change["comment"] else ""),
        flush=True,
    )
    return Response("ok")
