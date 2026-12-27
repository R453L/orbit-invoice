#!/usr/bin/env python3
"""Deploy the hosted judge demo to a Cloudflare Worker named orbit-invoice.

Uses the workspace Cloudflare connector helpers, so the API token stays in
the Secure Vault and reaches requests only as a surrogate. No dashboard
login, no DNS change, no custom domain. The Worker serves public/ through
the ASSETS binding and runs src/worker.js, which reuses the same invoice
and verification modules as the Node server. Reversible: delete the
orbit-invoice script in Cloudflare and the live link is gone, nothing else
on the account is touched.

Usage: python3 scripts/deploy-cloudflare.py [--dry-run]
"""
import argparse, json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.expanduser("~/workspace/custom-connectors/custom.cloudflare/bin")
sys.path.insert(0, BIN)
from cf import call  # noqa: E402
from deploy_static import scan, multipart, upload_bucket  # noqa: E402

SCRIPT = "orbit-invoice"
MODULES = {
    "src/worker.js": "application/javascript+module",
    "src/invoice.js": "application/javascript+module",
    "src/verify.js": "application/javascript+module",
    "src/stellar.js": "application/javascript+module",
    "src/seed.js": "application/javascript+module",
    "src/x402.js": "application/javascript+module",
    "src/openapi.js": "application/javascript+module",
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    files, special = scan(os.path.join(ROOT, "public"))
    modules = {}
    for rel, ctype in MODULES.items():
        with open(os.path.join(ROOT, rel), "rb") as fh:
            modules[rel] = (ctype, fh.read())
    print(f"{len(files)} static assets, {len(modules)} modules, "
          f"{sum(len(v[1]) for v in modules.values())} module bytes")
    if a.dry_run:
        return 0

    status, data, _ = call("GET", "/accounts")
    if status != 200 or not data.get("result"):
        print("accounts lookup failed", status); return 1
    account = data["result"][0]["id"]

    status, data, _ = call("GET", f"/accounts/{account}/workers/scripts")
    existing = [x.get("id") for x in (data.get("result") or [])]
    print("existing scripts:", existing)

    manifest = {p: {"hash": f["hash"], "size": f["size"]} for p, f in files.items()}
    status, data, _ = call(
        "POST", f"/accounts/{account}/workers/scripts/{SCRIPT}/assets-upload-session",
        {"manifest": manifest})
    if status not in (200, 201) or not data.get("success"):
        print("upload session failed", status, json.dumps(data)[:1000]); return 1
    result = data["result"]
    jwt, buckets = result["jwt"], result.get("buckets") or []
    by_hash = {}
    for f in files.values():
        by_hash.setdefault(f["hash"], f)
    completion = jwt if not buckets else None
    for i, bucket in enumerate(buckets, 1):
        status, data = upload_bucket(account, jwt, bucket, by_hash)
        print(f"bucket {i}/{len(buckets)}: {status} ({len(bucket)} files)")
        if status not in (201, 202):
            print(json.dumps(data)[:1000]); return 1
        if (data.get("result") or {}).get("jwt"):
            completion = data["result"]["jwt"]
    if not completion:
        print("no completion token returned"); return 1

    # Durable Object persistence: the API token has Workers Scripts Edit but
    # no KV or D1 permission, and SQLite Durable Objects run on the free
    # plan. Send the class migration only until the namespace exists.
    status, data, _ = call("GET", f"/accounts/{account}/workers/durable_objects/namespaces")
    namespaces = data.get("result") or []
    has_store = any(ns.get("class") == "InvoiceStore" and ns.get("script") == SCRIPT
                    for ns in namespaces)
    print("InvoiceStore namespace exists:", has_store)

    metadata = {
        "main_module": "src/worker.js",
        "compatibility_date": "2026-12-19",
        "compatibility_flags": ["nodejs_compat"],
        "bindings": [{"type": "assets", "name": "ASSETS"},
                     {"type": "durable_object_namespace", "name": "INVOICE_STORE",
                      "class_name": "InvoiceStore"}],
        "assets": {"jwt": completion, "binding": "ASSETS",
                   "config": {"html_handling": "none", "not_found_handling": "none"}},
        "annotations": {"workers/message": "Orbit Invoice hosted judge demo (testnet)"},
    }
    if not has_store:
        metadata["migrations"] = {"new_tag": "v1", "new_sqlite_classes": ["InvoiceStore"]}
    parts = [("metadata", None, "application/json", json.dumps(metadata).encode())]
    for rel, (ctype, raw) in modules.items():
        parts.append((rel, rel, ctype, raw))
    body, ctype = multipart(parts)
    status, data, _ = call("PUT", f"/accounts/{account}/workers/scripts/{SCRIPT}",
                           body, headers={"Content-Type": ctype})
    print("script PUT:", status)
    if status not in (200, 201) or not data.get("success"):
        print(json.dumps(data)[:1500]); return 1

    status, data, _ = call("POST",
        f"/accounts/{account}/workers/scripts/{SCRIPT}/subdomain",
        {"enabled": True, "previews_enabled": False})
    print("workers.dev subdomain enable:", status, json.dumps(data.get("result"))[:200])

    status, data, _ = call("GET", f"/accounts/{account}/workers/subdomain")
    sub = (data.get("result") or {}).get("subdomain")
    if sub:
        print(f"live: https://{SCRIPT}.{sub}.workers.dev")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
