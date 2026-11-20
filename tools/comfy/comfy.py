"""Minimal client for a local ComfyUI server (http://127.0.0.1:8188)."""
import json
import time
import urllib.parse
import urllib.request
import uuid

HOST = "http://127.0.0.1:8188"


def _req(path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(HOST + path, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def run(workflow, timeout=1800):
    """Queue a workflow (API format) and wait. Returns the history outputs dict."""
    pid = json.loads(_req("/prompt", {"prompt": workflow, "client_id": str(uuid.uuid4())}))["prompt_id"]
    start = time.time()
    while time.time() - start < timeout:
        hist = json.loads(_req(f"/history/{pid}"))
        if pid in hist:
            entry = hist[pid]
            status = entry.get("status", {})
            if status.get("status_str") == "error":
                raise RuntimeError(json.dumps(status.get("messages"), indent=1)[:3000])
            return entry["outputs"]
        time.sleep(2)
    raise TimeoutError(pid)


def download(file_info, dest):
    q = urllib.parse.urlencode(
        {"filename": file_info["filename"], "subfolder": file_info.get("subfolder", ""), "type": file_info.get("type", "output")}
    )
    with urllib.request.urlopen(f"{HOST}/view?{q}") as r, open(dest, "wb") as f:
        f.write(r.read())


def upload_image(path):
    boundary = uuid.uuid4().hex
    with open(path, "rb") as f:
        data = f.read()
    name = path.replace("\\", "/").split("/")[-1]
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\n"
        f"Content-Type: image/png\r\n\r\n".encode()
        + data
        + f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\ntrue\r\n--{boundary}--\r\n".encode()
    )
    req = urllib.request.Request(HOST + "/upload/image", data=body, headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["name"]
