"""Point Supabase Auth's own mail (signup, magic link, password reset) at the send.io relay.

Signs in to the relay before changing anything. `--check` reports and changes nothing.
"""
import json
import os
import smtplib
import sys
import urllib.request

HOST, PORT, MAILBOX, SENDER = "smtp.send.io", 587, "noreply@materialshub.gr", "Materials Hub"
TOKEN, REF = os.environ["SUPABASE_ACCESS_TOKEN"], os.environ["PROJECT_REF"]


def api(method, path, body=None):
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{REF}/{path}", method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", "User-Agent": "deploy-script/1.0"},
    )
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read() or b"null")


def current():
    cfg = api("GET", "config/auth")
    return {k: cfg.get(k) for k in ("smtp_host", "smtp_port", "smtp_user", "smtp_admin_email", "smtp_sender_name", "rate_limit_email_sent")}


rows = api("POST", "database/query", {"query": "select value from public.platform_secrets where key = 'SENDIO_API_KEY'"})
key = rows[0]["value"] if rows else None
if not key:
    sys.exit("SENDIO_API_KEY is not set in platform_secrets")
print(f"::add-mask::{key}")

with smtplib.SMTP(HOST, PORT, timeout=30) as smtp:
    smtp.starttls()
    smtp.login(MAILBOX, key)
print(f"Relay login works for {MAILBOX}")
print("Before:", current())

if "--check" not in sys.argv:
    api("PATCH", "config/auth", {
        "smtp_host": HOST, "smtp_port": str(PORT), "smtp_user": MAILBOX, "smtp_pass": key,
        "smtp_admin_email": MAILBOX, "smtp_sender_name": SENDER,
    })

after = current()
print("Now:", after)
if (after["smtp_host"], after["smtp_user"], after["smtp_admin_email"]) != (HOST, MAILBOX, MAILBOX):
    sys.exit("Supabase Auth is NOT sending through send.io")
