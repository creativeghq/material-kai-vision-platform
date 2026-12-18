"""Make Supabase Auth hand its own mail (signup, magic link, password reset) to `auth-email-hook`.

`--check` reports and changes nothing.
"""
import base64
import json
import os
import secrets
import sys
import urllib.request

TOKEN, REF = os.environ["SUPABASE_ACCESS_TOKEN"], os.environ["PROJECT_REF"]
HOOK = f"https://{REF}.supabase.co/functions/v1/auth-email-hook"


def api(method, path, body=None):
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{REF}/{path}", method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", "User-Agent": "deploy-script/1.0"},
    )
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read() or b"null")


def query(sql):
    return api("POST", "database/query", {"query": sql})


def secret(name):
    rows = query(f"select value from public.platform_secrets where key = '{name}'")
    value = rows[0]["value"] if rows else None
    if value:
        print(f"::add-mask::{value}")
    return value


def current():
    cfg = api("GET", "config/auth")
    return {k: cfg.get(k) for k in ("hook_send_email_enabled", "hook_send_email_uri", "smtp_host", "smtp_admin_email")}


print("Before:", current())
if "--check" not in sys.argv:
    hook_secret = secret("AUTH_EMAIL_HOOK_SECRET")
    if not hook_secret:
        hook_secret = "v1,whsec_" + base64.b64encode(secrets.token_bytes(32)).decode()
        print(f"::add-mask::{hook_secret}")
        query(
            "insert into public.platform_secrets (key, value, description, category, is_sensitive) values "
            f"('AUTH_EMAIL_HOOK_SECRET', '{hook_secret}', "
            "'Signs Supabase Auth Send Email hook calls. Set by the auth-email workflow; the function fails closed when unset.', 'email', true) "
            "on conflict (key) do update set value = excluded.value, updated_at = now()"
        )
    api("PATCH", "config/auth", {
        "hook_send_email_enabled": True, "hook_send_email_uri": HOOK, "hook_send_email_secrets": hook_secret,
    })

after = current()
print("Now:", after)
if not after["hook_send_email_enabled"] or after["hook_send_email_uri"] != HOOK:
    sys.exit("Supabase Auth is NOT sending through auth-email-hook")
