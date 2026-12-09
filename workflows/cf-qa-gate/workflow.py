"""Enterprise Code Factory Stage 4 QA Gate (run_workflow pipeline).

Self-contained top-level-await workflow script (zero local repo imports).
Orchestrates parallel decoupled cf-reviewer, cf-tester, and optional 3-viewport
browser audit (<= 3 concurrent agents), producing a strict SHIP/BLOCK verdict.

Optional deterministic DESIGN.md regression gate (spec design-md-integration §3.6):
when ``design_md_base_ref`` is set and ``<target_dir>/DESIGN.md`` exists, the
base revision is extracted with ``git show`` and compared via
``skills/cf-design-tokens/scripts/designmd-adapter.mjs diff`` (argv only,
shell=False, bounded timeouts). The gate fails closed except for the documented
``DESIGNMD_NOT_INSTALLED`` skip; it never auto-installs the adapter.
"""
# ruff: noqa: F821

from __future__ import annotations

import json
import os
import pathlib
import re
import subprocess
import tempfile
from typing import Any, Callable

_ALLOWED_ARG_KEYS = frozenset(
    {
        "target_dir",
        "spec_path",
        "verify_cmd",
        "preview_url",
        "run_browser_audit",
        "run_a11y_gate",
        "mwg_legacy_scan",
        "design_md_base_ref",
        "visual_assets_manifest",
    }
)
_PREVIEW_URL_RE = re.compile(r"\Ahttps?://[A-Za-z0-9._-]+(:[0-9]+)?(/.*)?\Z")
_REQUIRED_VIEWPORTS = (375, 768, 1440)
_ALLOWED_MWG_MODES = frozenset({"off", "warn", "strict"})

_DESIGN_REF_RE = re.compile(r"\A[A-Za-z0-9._/-]{1,100}\Z")
_GIT_SHOW_TIMEOUT_S = 10
_ADAPTER_TIMEOUT_S = 30
_A11Y_GATE_TIMEOUT_S = 60
_MAX_DESIGN_MD_BYTES = 512 * 1024
_ADAPTER_REL_PARTS = ("skills", "cf-design-tokens", "scripts", "designmd-adapter.mjs")
_MWG_ADAPTER_REL_PARTS = ("skills", "cf-next-verify", "scripts", "mwg-adapter.mjs")
_VISUAL_AUDIT_REL_PARTS = ("skills", "cf-visual-assets", "scripts", "audit-visual-assets.mjs")
_VERIFY_MAP_REL_PARTS = ("skills", "cf-verify-map", "scripts", "run-verify-map.mjs")
_DEFAULT_VISUAL_MANIFEST_REL = "design/assets/assets.manifest.json"
_FEATURE_MAP_REL = ".memory/feature-map.md"
DESIGN_GATE_NOT_INSTALLED_NOTE = "design gate skipped: adapter not installed"
MWG_NOT_INSTALLED_NOTE = "mwg legacy-scan skipped: adapter not installed"
A11Y_FALLBACK_NOTE = "a11y runtime gate fell back to Chrome DevTools / browser diagnostic audit"
_DETAIL_MAX = 300


def _validate_rel_path(value: str, field_name: str) -> str:
    if "\x00" in value or not value.strip():
        raise ValueError(f"{field_name} must be a non-empty path")
    parts = pathlib.PurePosixPath(value.replace("\\", "/")).parts
    if ".." in parts:
        raise ValueError(f"{field_name} must not contain '..' traversal")
    return value.strip()


def validate_qa_args(raw_args: Any) -> dict[str, Any]:
    """Fail-closed validation matching workflows/cf-qa-gate/workflow.json."""
    if not isinstance(raw_args, dict):
        raise ValueError("args must be a JSON object")

    unknown = sorted(set(raw_args.keys()) - _ALLOWED_ARG_KEYS)
    if unknown:
        raise ValueError(f"Unsupported arg(s): {', '.join(unknown)}")

    verify_cmd = raw_args.get("verify_cmd")
    if (
        not isinstance(verify_cmd, str)
        or not verify_cmd.strip()
        or len(verify_cmd) > 400
    ):
        raise ValueError("verify_cmd must be a non-empty string (<= 400 chars)")

    target_dir_raw = raw_args.get("target_dir", ".")
    if not isinstance(target_dir_raw, str):
        raise ValueError("target_dir must be a string")
    target_dir = _validate_rel_path(target_dir_raw, "target_dir")

    spec_path: str | None = None
    if "spec_path" in raw_args and raw_args["spec_path"] is not None:
        raw_spec = raw_args["spec_path"]
        if not isinstance(raw_spec, str):
            raise ValueError("spec_path must be a string")
        spec_path = _validate_rel_path(raw_spec, "spec_path")

    preview_url: str | None = None
    if "preview_url" in raw_args and raw_args["preview_url"] is not None:
        raw_url = raw_args["preview_url"]
        if not isinstance(raw_url, str) or not _PREVIEW_URL_RE.match(raw_url):
            raise ValueError("preview_url must match ^https?://[host](:port)?(/...)?$")
        preview_url = raw_url

    run_browser_audit = raw_args.get("run_browser_audit", False)
    if not isinstance(run_browser_audit, bool):
        raise ValueError("run_browser_audit must be a boolean")

    run_a11y_gate = raw_args.get("run_a11y_gate", False)
    if not isinstance(run_a11y_gate, bool):
        raise ValueError("run_a11y_gate must be a boolean")

    mwg_legacy_scan = raw_args.get("mwg_legacy_scan", "off")
    if not isinstance(mwg_legacy_scan, str) or mwg_legacy_scan not in _ALLOWED_MWG_MODES:
        raise ValueError("mwg_legacy_scan must be one of 'off', 'warn', or 'strict'")

    design_md_base_ref: str | None = None
    if raw_args.get("design_md_base_ref") is not None:
        design_md_base_ref = validate_design_ref(raw_args["design_md_base_ref"])

    visual_assets_manifest: str | None = None
    if raw_args.get("visual_assets_manifest") is not None:
        raw_manifest = raw_args["visual_assets_manifest"]
        if not isinstance(raw_manifest, str) or len(raw_manifest.strip()) > 260:
            raise ValueError("visual_assets_manifest must be a string (<= 260 chars)")
        visual_assets_manifest = _validate_rel_path(raw_manifest, "visual_assets_manifest")

    return {
        "target_dir": target_dir,
        "spec_path": spec_path,
        "verify_cmd": verify_cmd.strip(),
        "preview_url": preview_url,
        "run_browser_audit": run_browser_audit,
        "run_a11y_gate": run_a11y_gate,
        "mwg_legacy_scan": mwg_legacy_scan,
        "design_md_base_ref": design_md_base_ref,
        "visual_assets_manifest": visual_assets_manifest,
    }


def validate_design_ref(value: Any) -> str:
    """Validate a git base ref for the DESIGN.md gate (argv-safe, fail closed).

    Beyond the workflow.json pattern, refs may not start with '-' (git option
    injection) and may not contain '..' (range syntax / traversal).
    """
    if not isinstance(value, str) or not _DESIGN_REF_RE.match(value):
        raise ValueError("design_md_base_ref must match ^[A-Za-z0-9._/-]{1,100}$")
    if value.startswith("-") or ".." in value:
        raise ValueError("design_md_base_ref must not start with '-' or contain '..'")
    return value


def _short(text: Any) -> str:
    flat = " ".join(str(text or "").split())
    return flat[:_DETAIL_MAX]


def _stderr_error_code(stderr: str) -> str | None:
    """Extract the adapter's ``{code, message}`` error code from stderr JSON lines."""
    for line in reversed((stderr or "").splitlines()):
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and isinstance(obj.get("code"), str):
            return obj["code"]
    return None


def _parse_diff_verdict(stdout: str) -> dict[str, Any] | None:
    """Parse and shape-check a DesignDiffVerdict (spec §3.1); None if invalid."""
    text = (stdout or "").strip()
    candidates = [text] + [ln.strip() for ln in reversed(text.splitlines()) if ln.strip()]
    for cand in candidates:
        try:
            obj = json.loads(cand)
        except json.JSONDecodeError:
            continue
        if not isinstance(obj, dict):
            continue
        delta = obj.get("deltaErrors")
        if (
            obj.get("verdict") in ("SHIP", "BLOCK")
            and isinstance(obj.get("regression"), bool)
            and isinstance(delta, int)
            and not isinstance(delta, bool)
            and all(
                isinstance(obj.get(k), list) and all(isinstance(i, str) for i in obj[k])
                for k in ("removedTokens", "modifiedTokens", "reasons")
            )
        ):
            return obj
    return None


def evaluate_design_diff(
    returncode: int, stdout: str, stderr: str, base_ref: str = "base"
) -> dict[str, Any]:
    """Pure decision logic mapping adapter output to blocking / non-blocking findings.

    * exit 2 + DESIGNMD_NOT_INSTALLED -> non-blocking skip note (never auto-install)
    * exit 0/1 + valid DesignDiffVerdict -> BLOCK iff verdict BLOCK, regression, or
      deltaErrors > 0; removed tokens are non-blocking warnings
    * anything else -> blocking (fail closed)
    """
    blocking: list[str] = []
    non_blocking: list[str] = []
    code = _stderr_error_code(stderr)

    if returncode == 2 and (code == "DESIGNMD_NOT_INSTALLED" or "DESIGNMD_NOT_INSTALLED" in (stderr or "")):
        return {"status": "SKIPPED", "blocking": [], "non_blocking": [DESIGN_GATE_NOT_INSTALLED_NOTE]}

    verdict = _parse_diff_verdict(stdout) if returncode in (0, 1) else None
    if verdict is None:
        reason = code or _short(stderr) or "no parseable DesignDiffVerdict on stdout"
        blocking.append(f"Design gate failed (adapter exit {returncode}): {_short(reason)}")
        return {"status": "ERROR", "blocking": blocking, "non_blocking": []}

    is_block = (
        verdict["verdict"] == "BLOCK" or verdict["regression"] or verdict["deltaErrors"] > 0
    )
    if returncode == 1 and not is_block:
        blocking.append(
            "Design gate failed: adapter exited 1 but reported SHIP (inconsistent verdict)"
        )
        return {"status": "ERROR", "blocking": blocking, "non_blocking": []}

    if is_block:
        reasons = [r.strip() for r in verdict["reasons"] if r.strip()]
        if reasons:
            blocking.extend(f"Design regression vs {base_ref}: {_short(r)}" for r in reasons)
        else:
            blocking.append(
                f"Design regression vs {base_ref}: regression={verdict['regression']}, "
                f"deltaErrors={verdict['deltaErrors']}"
            )
    if verdict["removedTokens"]:
        non_blocking.append(
            f"DESIGN.md removed token(s) vs {base_ref}: "
            + _short(", ".join(sorted(verdict["removedTokens"])))
        )
    return {
        "status": "BLOCK" if is_block else "SHIP",
        "blocking": blocking,
        "non_blocking": non_blocking,
    }


def _resolve_plugin_root() -> pathlib.Path | None:
    """Plugin root = two levels above this workflow.py (workflows/cf-qa-gate/)."""
    candidates: list[str] = []
    file_global = globals().get("__file__")
    if isinstance(file_global, str):
        candidates.append(file_global)
    candidates.append(_resolve_plugin_root.__code__.co_filename)
    for cand in candidates:
        path = pathlib.Path(cand)
        if path.name == "workflow.py" and path.parent.name == "cf-qa-gate":
            root = path.resolve().parents[2]
            if root.joinpath(*_ADAPTER_REL_PARTS).is_file():
                return root
    return None


def run_design_gate(
    validated: dict[str, Any],
    *,
    runner: Callable[..., Any] | None = None,
    plugin_root: pathlib.Path | None = None,
    cwd: str | None = None,
) -> dict[str, Any] | None:
    """Run the optional DESIGN.md regression gate. Returns None when not requested."""
    ref = validated.get("design_md_base_ref")
    if not ref:
        return None
    ref = validate_design_ref(ref)
    run = runner or subprocess.run
    target = (pathlib.Path(cwd or os.getcwd()) / validated["target_dir"]).resolve()
    head = target / "DESIGN.md"
    if head.is_symlink() or not head.is_file():
        return {"status": "SKIPPED", "blocking": [], "non_blocking": []}

    root = plugin_root if plugin_root is not None else _resolve_plugin_root()
    adapter = root.joinpath(*_ADAPTER_REL_PARTS) if root is not None else None
    if adapter is None or not adapter.is_file():
        return {
            "status": "ERROR",
            "blocking": ["Design gate failed: designmd-adapter.mjs not found in plugin root"],
            "non_blocking": [],
        }

    try:
        git = run(
            ["git", "show", f"{ref}:./DESIGN.md"],
            cwd=str(target),
            capture_output=True,
            timeout=_GIT_SHOW_TIMEOUT_S,
            check=False,
            shell=False,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        return {
            "status": "ERROR",
            "blocking": [f"Design gate failed: git show {ref}:DESIGN.md error: {_short(exc)}"],
            "non_blocking": [],
        }
    git_err = git.stderr.decode("utf-8", "replace") if isinstance(git.stderr, bytes) else str(git.stderr or "")
    if git.returncode != 0:
        if "does not exist in" in git_err or "exists on disk, but not in" in git_err:
            return {
                "status": "SKIPPED",
                "blocking": [],
                "non_blocking": [f"design gate skipped: DESIGN.md absent at base ref {ref}"],
            }
        return {
            "status": "ERROR",
            "blocking": [
                f"Design gate failed: git show {ref}:DESIGN.md exit {git.returncode}: {_short(git_err)}"
            ],
            "non_blocking": [],
        }
    base_bytes = git.stdout if isinstance(git.stdout, bytes) else str(git.stdout or "").encode("utf-8")
    if len(base_bytes) > _MAX_DESIGN_MD_BYTES:
        return {
            "status": "ERROR",
            "blocking": [f"Design gate failed: base DESIGN.md exceeds {_MAX_DESIGN_MD_BYTES} bytes"],
            "non_blocking": [],
        }

    # The adapter confines --base/--head to its cwd, so the temp copy lives in target_dir.
    fd, tmp_name = tempfile.mkstemp(prefix=".cf-design-base-", suffix=".DESIGN.md", dir=str(target))
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(base_bytes)
        try:
            res = run(
                ["node", str(adapter), "diff", "--base", tmp_name, "--head", str(head)],
                cwd=str(target),
                capture_output=True,
                text=True,
                timeout=_ADAPTER_TIMEOUT_S,
                check=False,
                shell=False,
            )
        except (subprocess.TimeoutExpired, OSError) as exc:
            return {
                "status": "ERROR",
                "blocking": [f"Design gate failed: adapter error: {_short(exc)}"],
                "non_blocking": [],
            }
    finally:
        try:
            os.unlink(tmp_name)
        except FileNotFoundError:
            pass
    return evaluate_design_diff(res.returncode, res.stdout or "", res.stderr or "", ref)


def _parse_visual_audit_verdict(stdout: str) -> dict[str, Any] | None:
    """Parse and shape-check audit-visual-assets.mjs --json stdout."""
    text = (stdout or "").strip()
    candidates = [text] + [ln.strip() for ln in reversed(text.splitlines()) if ln.strip()]
    for cand in candidates:
        try:
            obj = json.loads(cand)
        except json.JSONDecodeError:
            continue
        if not isinstance(obj, dict):
            continue
        if (
            obj.get("verdict") in ("PASS", "FAIL")
            and isinstance(obj.get("counts"), dict)
            and isinstance(obj.get("findings"), list)
        ):
            return obj
    return None


def evaluate_visual_assets_audit(
    returncode: int, stdout: str, stderr: str = ""
) -> dict[str, Any]:
    """Pure decision logic mapping audit-visual-assets.mjs output to SHIP/BLOCK."""
    blocking: list[str] = []
    non_blocking: list[str] = []
    parsed = _parse_visual_audit_verdict(stdout) if returncode in (0, 1) else None
    if parsed is None:
        reason = _short(stderr) or "no parseable audit-visual-assets verdict on stdout"
        return {
            "status": "ERROR",
            "blocking": [f"Visual assets gate failed (exit {returncode}): {reason}"],
            "non_blocking": [],
        }

    for finding in parsed["findings"]:
        if not isinstance(finding, dict):
            continue
        code = str(finding.get("code", "UNKNOWN"))
        sev = str(finding.get("severity", "error")).lower()
        msg = _short(finding.get("message", ""))
        fpath = str(finding.get("path", ""))
        label = f"Visual asset {code} ({fpath}): {msg}" if fpath else f"Visual asset {code}: {msg}"
        if sev == "warning":
            non_blocking.append(label)
        else:
            blocking.append(label)

    is_fail = parsed["verdict"] != "PASS" or returncode != 0 or bool(blocking)
    if is_fail and not blocking:
        blocking.append(f"Visual assets gate failed with verdict={parsed['verdict']} (exit {returncode})")

    return {
        "status": "BLOCK" if is_fail else "PASS",
        "blocking": blocking,
        "non_blocking": non_blocking,
    }


def _resolve_visual_audit_manifest(
    validated: dict[str, Any], cwd: str | None = None
) -> tuple[pathlib.Path, str | None]:
    target = (pathlib.Path(cwd or os.getcwd()) / validated["target_dir"]).resolve()
    explicit = validated.get("visual_assets_manifest")
    if explicit:
        return target, explicit
    default_manifest = target / _DEFAULT_VISUAL_MANIFEST_REL
    if default_manifest.is_file() and not default_manifest.is_symlink():
        return target, _DEFAULT_VISUAL_MANIFEST_REL
    return target, None


def run_visual_assets_gate(
    validated: dict[str, Any],
    *,
    runner: Callable[..., Any] | None = None,
    plugin_root: pathlib.Path | None = None,
    cwd: str | None = None,
) -> dict[str, Any] | None:
    """Run audit-visual-assets.mjs synchronously (for unit tests / non-tool contexts)."""
    target, manifest_rel = _resolve_visual_audit_manifest(validated, cwd=cwd)
    if manifest_rel is None:
        return None
    root = plugin_root if plugin_root is not None else _resolve_plugin_root()
    script = root.joinpath(*_VISUAL_AUDIT_REL_PARTS) if root is not None else None
    if script is None or not script.is_file():
        return {
            "status": "ERROR",
            "blocking": ["Visual assets gate failed: audit-visual-assets.mjs not found in plugin root"],
            "non_blocking": [],
        }
    run = runner or subprocess.run
    try:
        res = run(
            ["node", str(script), "--root", str(target), "--manifest", manifest_rel, "--json"],
            cwd=str(target),
            capture_output=True,
            text=True,
            timeout=_ADAPTER_TIMEOUT_S,
            check=False,
            shell=False,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        return {
            "status": "ERROR",
            "blocking": [f"Visual assets gate failed: {_short(exc)}"],
            "non_blocking": [],
        }
    return evaluate_visual_assets_audit(res.returncode, res.stdout or "", res.stderr or "")


def _parse_a11y_report(stdout: str) -> dict[str, Any] | None:
    """Parse and shape-check run-verify-map.mjs --a11y JSON stdout."""
    text = (stdout or "").strip()
    candidates = [text] + [ln.strip() for ln in reversed(text.splitlines()) if ln.strip()]
    for cand in candidates:
        try:
            obj = json.loads(cand)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and isinstance(obj.get("results"), list):
            return obj
    return None


def _format_a11y_finding(item: dict[str, Any], route: str, viewport: Any) -> str:
    code = str(item.get("code", "A11Y_FAIL"))
    selector = str(item.get("selector", "") or "").strip()
    detail = _short(item.get("detail", ""))
    loc = f"{route}@{viewport}" if route and viewport is not None else (route or "page")
    prefix = f"A11y {code} ({loc})"
    if selector and detail:
        return f"{prefix}: {selector} - {detail}"
    if detail:
        return f"{prefix}: {detail}"
    if selector:
        return f"{prefix}: {selector}"
    return prefix


def evaluate_a11y_gate(
    returncode: int, stdout: str, stderr: str = ""
) -> dict[str, Any]:
    """Pure decision logic mapping run-verify-map.mjs --a11y output to PASS/BLOCK/FALLBACK."""
    if returncode == 3:
        return {
            "status": "FALLBACK",
            "blocking": [],
            "non_blocking": [A11Y_FALLBACK_NOTE],
        }

    blocking: list[str] = []
    non_blocking: list[str] = []
    parsed = _parse_a11y_report(stdout) if returncode in (0, 1) else None

    if parsed is None:
        reason = _short(stderr) or _short(stdout) or "no parseable verify-map report on stdout"
        return {
            "status": "ERROR",
            "blocking": [f"A11y runtime gate failed (exit {returncode}): {reason}"],
            "non_blocking": [],
        }

    for entry in parsed["results"]:
        if not isinstance(entry, dict):
            continue
        route = str(entry.get("route") or entry.get("url") or "")
        vp = entry.get("viewport")
        a11y = entry.get("a11y")
        if isinstance(a11y, dict):
            for item in a11y.get("blocking", []) or []:
                if isinstance(item, dict):
                    blocking.append(_format_a11y_finding(item, route, vp))
            for key in ("warnings", "needsReview"):
                for item in a11y.get(key, []) or []:
                    if isinstance(item, dict):
                        non_blocking.append(_format_a11y_finding(item, route, vp))

    if returncode == 1 and not blocking:
        for entry in parsed["results"]:
            if not isinstance(entry, dict):
                continue
            route = str(entry.get("route") or entry.get("url") or "")
            for err in entry.get("errors", []) or []:
                if isinstance(err, str) and err.strip():
                    blocking.append(f"A11y runtime gate ({route or 'page'}): {_short(err)}")
        if not blocking:
            reason = _short(stderr) or "a11y runtime gate exited 1"
            blocking.append(f"A11y runtime gate failed (exit 1): {reason}")

    is_block = returncode != 0 or bool(blocking)
    return {
        "status": "BLOCK" if is_block else "PASS",
        "blocking": blocking,
        "non_blocking": non_blocking,
    }


def run_a11y_gate(
    validated: dict[str, Any],
    *,
    runner: Callable[..., Any] | None = None,
    plugin_root: pathlib.Path | None = None,
    cwd: str | None = None,
) -> dict[str, Any] | None:
    """Run the optional WCAG 2.2 AA runtime gate via run-verify-map.mjs --a11y."""
    if not validated.get("run_a11y_gate"):
        return None
    target = (pathlib.Path(cwd or os.getcwd()) / validated["target_dir"]).resolve()
    feature_map = target / _FEATURE_MAP_REL
    if feature_map.is_symlink() or not feature_map.is_file():
        return {"status": "SKIPPED", "blocking": [], "non_blocking": []}

    root = plugin_root if plugin_root is not None else _resolve_plugin_root()
    script = root.joinpath(*_VERIFY_MAP_REL_PARTS) if root is not None else None
    if script is None or not script.is_file():
        return {
            "status": "ERROR",
            "blocking": ["A11y runtime gate failed: run-verify-map.mjs not found in plugin root"],
            "non_blocking": [],
        }

    run = runner or subprocess.run
    try:
        res = run(
            ["node", str(script), "--map", _FEATURE_MAP_REL, "--all-viewports", "--a11y"],
            cwd=str(target),
            capture_output=True,
            text=True,
            timeout=_A11Y_GATE_TIMEOUT_S,
            check=False,
            shell=False,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        return {
            "status": "ERROR",
            "blocking": [f"A11y runtime gate failed: {_short(exc)}"],
            "non_blocking": [],
        }
    return evaluate_a11y_gate(res.returncode, res.stdout or "", res.stderr or "")


def _parse_mwg_report(stdout: str) -> dict[str, Any] | None:
    """Parse and shape-check mwg-adapter.mjs legacy-scan --json stdout."""
    text = (stdout or "").strip()
    if not text:
        return None
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(obj, dict):
        return None
    if obj.get("status") not in ("PASS", "WARN", "FAIL") or not isinstance(obj.get("rules"), list):
        return None
    return obj


def evaluate_mwg_gate(
    returncode: int, stdout: str, stderr: str = "", mode: str = "warn"
) -> dict[str, Any]:
    """Pure decision logic mapping mwg-adapter.mjs legacy-scan output to PASS/WARN/BLOCK/SKIPPED."""
    if returncode == 2 and _stderr_error_code(stderr) in {
        "MWG_NOT_INSTALLED",
        "MWG_NODE_VERSION_TOO_OLD",
    }:
        return {
            "status": "SKIPPED",
            "blocking": [],
            "non_blocking": [MWG_NOT_INSTALLED_NOTE],
        }

    parsed = _parse_mwg_report(stdout) if returncode in (0, 1) else None
    if parsed is None:
        err_code = _stderr_error_code(stderr)
        reason = err_code or _short(stderr) or "no parseable mwg-adapter report on stdout"
        return {
            "status": "ERROR",
            "blocking": [f"MWG legacy-scan failed (exit {returncode}): {reason}"],
            "non_blocking": [],
        }

    findings_labels: list[str] = []
    for rule in parsed["rules"]:
        if not isinstance(rule, dict):
            continue
        rule_id = str(rule.get("ruleId", "unknown"))
        rubric = rule.get("verifierRubric") if isinstance(rule.get("verifierRubric"), dict) else {}
        keep_hint = _short((rubric.get("keepWhen") or [""])[0])
        for item in rule.get("findings") or []:
            if not isinstance(item, dict):
                continue
            fpath = str(item.get("file", ""))
            line = item.get("line", 0)
            msg = _short(item.get("message", ""))
            rubric_note = f" [keepWhen: {keep_hint}]" if keep_hint else ""
            findings_labels.append(f"MWG {rule_id} ({fpath}:{line}): {msg}{rubric_note}")

    if returncode != 0 and mode != "strict":
        err_code = _stderr_error_code(stderr)
        reason = err_code or _short(stderr) or f"mwg legacy-scan exited {returncode}"
        return {
            "status": "ERROR",
            "blocking": [f"MWG legacy-scan failed (exit {returncode}): {reason}"],
            "non_blocking": [],
        }

    is_strict_fail = mode == "strict" and (
        returncode == 1 or parsed.get("status") == "FAIL" or bool(findings_labels)
    )
    if is_strict_fail:
        if not findings_labels:
            findings_labels.append("MWG legacy-scan failed in strict mode")
        return {
            "status": "BLOCK",
            "blocking": findings_labels,
            "non_blocking": [],
        }

    if findings_labels:
        return {
            "status": "WARN",
            "blocking": [],
            "non_blocking": findings_labels,
        }
    return {"status": "PASS", "blocking": [], "non_blocking": []}


def run_mwg_gate(
    validated: dict[str, Any],
    *,
    runner: Callable[..., Any] | None = None,
    plugin_root: pathlib.Path | None = None,
    cwd: str | None = None,
) -> dict[str, Any] | None:
    """Run the optional Modern Web Guidance legacy-scan triage gate."""
    mode = str(validated.get("mwg_legacy_scan", "off"))
    if mode == "off":
        return None
    target = (pathlib.Path(cwd or os.getcwd()) / validated["target_dir"]).resolve()
    root = plugin_root if plugin_root is not None else _resolve_plugin_root()
    adapter = root.joinpath(*_MWG_ADAPTER_REL_PARTS) if root is not None else None
    if adapter is None or not adapter.is_file():
        return {
            "status": "ERROR",
            "blocking": ["MWG legacy-scan failed: mwg-adapter.mjs not found in plugin root"],
            "non_blocking": [],
        }

    run = runner or subprocess.run
    child_env = {**os.environ, "DISABLE_TELEMETRY": "1"}
    try:
        res = run(
            ["node", str(adapter), "legacy-scan", "--target", ".", "--mode", mode, "--json"],
            cwd=str(target),
            env=child_env,
            capture_output=True,
            text=True,
            timeout=_ADAPTER_TIMEOUT_S,
            check=False,
            shell=False,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        return {
            "status": "ERROR",
            "blocking": [f"MWG legacy-scan failed: {_short(exc)}"],
            "non_blocking": [],
        }
    return evaluate_mwg_gate(res.returncode, res.stdout or "", res.stderr or "", mode=mode)


def _clean_str_list(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if isinstance(item, str):
            text = item.strip()
            if text and text not in seen:
                seen.add(text)
                out.append(text)
    return out


def synthesize_qa_verdict(
    review: dict[str, Any] | None,
    tests: dict[str, Any] | None,
    browser_res: dict[str, Any] | None,
    validated_args: dict[str, Any],
    design_res: dict[str, Any] | None = None,
    visual_assets_res: dict[str, Any] | None = None,
    a11y_res: dict[str, Any] | None = None,
    mwg_res: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Synthesize reviewer, tester, optional browser, design, visual-asset, a11y, and MWG gate results into SHIP/BLOCK."""
    blocking: list[str] = []
    non_blocking: list[str] = []

    review_obj = review if isinstance(review, dict) else {}
    tests_obj = tests if isinstance(tests, dict) else {}

    review_status = str(review_obj.get("status", "BLOCK")).upper()
    blocking.extend(_clean_str_list(review_obj.get("blocking_defects")))
    non_blocking.extend(_clean_str_list(review_obj.get("non_blocking")))
    if review_status != "SHIP" and not blocking:
        blocking.append("cf-reviewer did not issue SHIP status")

    checks_passed = bool(tests_obj.get("passed", False))
    test_failures = _clean_str_list(tests_obj.get("failures"))
    blocking.extend(test_failures)
    if not checks_passed and not test_failures:
        blocking.append(f"Verification command failed: {validated_args['verify_cmd']}")

    if isinstance(design_res, dict):
        blocking.extend(_clean_str_list(design_res.get("blocking")))
        non_blocking.extend(_clean_str_list(design_res.get("non_blocking")))

    if isinstance(visual_assets_res, dict):
        blocking.extend(_clean_str_list(visual_assets_res.get("blocking")))
        non_blocking.extend(_clean_str_list(visual_assets_res.get("non_blocking")))

    if isinstance(a11y_res, dict):
        blocking.extend(_clean_str_list(a11y_res.get("blocking")))
        non_blocking.extend(_clean_str_list(a11y_res.get("non_blocking")))

    if isinstance(mwg_res, dict):
        blocking.extend(_clean_str_list(mwg_res.get("blocking")))
        non_blocking.extend(_clean_str_list(mwg_res.get("non_blocking")))

    viewports_verified: list[int] = []
    browser_ok = True
    if validated_args.get("run_browser_audit"):
        if not validated_args.get("preview_url"):
            browser_ok = False
            blocking.append("run_browser_audit enabled without preview_url")
        elif not isinstance(browser_res, dict):
            browser_ok = False
            blocking.append("Browser 3-viewport audit returned no result")
        else:
            raw_vps = browser_res.get("viewports_verified", [])
            if isinstance(raw_vps, list):
                for vp in raw_vps:
                    if isinstance(vp, int) and not isinstance(vp, bool):
                        if vp not in viewports_verified:
                            viewports_verified.append(vp)
            console_errors = _clean_str_list(browser_res.get("console_errors"))
            overflow_vps = browser_res.get("overflow_viewports", [])
            if console_errors:
                browser_ok = False
                blocking.extend(f"Console error: {e}" for e in console_errors)
            if isinstance(overflow_vps, list) and overflow_vps:
                browser_ok = False
                blocking.append(f"Viewport horizontal overflow detected: {overflow_vps}")
            if not bool(browser_res.get("passed", False)):
                browser_ok = False
                if not console_errors and not overflow_vps:
                    blocking.append("Browser visual audit reported failure")
            if set(_REQUIRED_VIEWPORTS) - set(viewports_verified):
                browser_ok = False
                blocking.append(
                    f"Missing required viewports in browser audit: "
                    f"{sorted(set(_REQUIRED_VIEWPORTS) - set(viewports_verified))}"
                )

    deduped_blocking = _clean_str_list(blocking)
    verdict = (
        "SHIP"
        if (
            review_status == "SHIP"
            and checks_passed
            and browser_ok
            and not deduped_blocking
        )
        else "BLOCK"
    )

    review_summary = str(review_obj.get("summary", "")).strip()
    test_summary = str(tests_obj.get("command_summary", "")).strip()
    design_note = (
        f"Design gate vs {validated_args.get('design_md_base_ref')}: "
        f"{design_res.get('status', 'UNKNOWN')}. "
        if isinstance(design_res, dict)
        else ""
    )
    visual_note = (
        f"Visual assets gate: {visual_assets_res.get('status', 'UNKNOWN')}. "
        if isinstance(visual_assets_res, dict)
        else ""
    )
    a11y_note = (
        f"A11y runtime gate: {a11y_res.get('status', 'UNKNOWN')}. "
        if isinstance(a11y_res, dict)
        else ""
    )
    mwg_note = (
        f"MWG legacy-scan gate: {mwg_res.get('status', 'UNKNOWN')}. "
        if isinstance(mwg_res, dict)
        else ""
    )
    answerability = (
        f"QA Gate {verdict} for target '{validated_args['target_dir']}'. "
        f"Verification '{validated_args['verify_cmd']}' passed={checks_passed}. "
        f"Blocking defects: {len(deduped_blocking)}. "
        + design_note
        + visual_note
        + a11y_note
        + mwg_note
        + (f"Review: {review_summary} " if review_summary else "")
        + (f"Tests: {test_summary}" if test_summary else "")
    ).strip()

    return {
        "verdict": verdict,
        "blocking_defects": deduped_blocking,
        "non_blocking": _clean_str_list(non_blocking),
        "checks_passed": checks_passed,
        "viewports_verified": viewports_verified,
        "answerability_statement": answerability,
    }


async def run_qa_gate(raw_args: Any) -> dict[str, Any]:
    """Execute Stage 4 decoupled parallel QA gate."""
    validated = validate_qa_args(raw_args)

    phase("Trajectory & Context")
    recent_errors: list[str] = []
    try:
        steps = await trajectory(tools=["run_command"], last=15)
        for step in steps or []:
            status = step.get("status") if isinstance(step, dict) else getattr(step, "status", None)
            output = step.get("output") if isinstance(step, dict) else getattr(step, "output", None)
            if status == "ERROR" and isinstance(output, str) and output.strip():
                recent_errors.append(output.strip()[:400])
    except Exception as exc:
        if getattr(exc, "denied", False):
            log("trajectory() access denied; continuing without prior step history")
        else:
            raise

    workspace_hint = WORKSPACES[0] if WORKSPACES else validated["target_dir"]
    log(
        f"Starting Stage 4 QA Gate in {workspace_hint} "
        f"(recent_cmd_errors={len(recent_errors)}, browser={validated['run_browser_audit']})"
    )

    design_res: dict[str, Any] | None = None
    if validated.get("design_md_base_ref"):
        phase("Design Regression Gate")
        design_res = run_design_gate(validated)
        if design_res is not None:
            log(f"Design gate status: {design_res.get('status')}")

    visual_assets_res: dict[str, Any] | None = None
    _va_target, va_manifest = _resolve_visual_audit_manifest(validated)
    if va_manifest is not None:
        phase("Visual Assets Provenance Gate")
        visual_assets_res = run_visual_assets_gate(validated)
        if visual_assets_res is not None:
            log(f"Visual assets gate status: {visual_assets_res.get('status')}")

    a11y_res: dict[str, Any] | None = None
    if validated.get("run_a11y_gate"):
        phase("A11y Runtime Gate")
        a11y_res = run_a11y_gate(validated)
        if a11y_res is not None:
            log(f"A11y runtime gate status: {a11y_res.get('status')}")

    mwg_res: dict[str, Any] | None = None
    if validated.get("mwg_legacy_scan", "off") != "off":
        phase("MWG Legacy-Scan Triage Gate")
        mwg_res = run_mwg_gate(validated)
        if mwg_res is not None:
            log(f"MWG legacy-scan gate status: {mwg_res.get('status')}")

    phase("Decoupled Parallel QA")
    review_schema = {
        "type": "object",
        "required": ["status", "blocking_defects", "non_blocking", "summary"],
        "properties": {
            "status": {"type": "string", "enum": ["SHIP", "BLOCK"]},
            "blocking_defects": {"type": "array", "items": {"type": "string"}},
            "non_blocking": {"type": "array", "items": {"type": "string"}},
            "summary": {"type": "string"},
        },
    }
    tester_schema = {
        "type": "object",
        "required": ["passed", "failures", "command_summary"],
        "properties": {
            "passed": {"type": "boolean"},
            "failures": {"type": "array", "items": {"type": "string"}},
            "command_summary": {"type": "string"},
        },
    }

    spec_note = f"Locked spec: {validated['spec_path']}. " if validated["spec_path"] else ""
    error_note = (
        f"Recent failed command snippets: {json.dumps(recent_errors[:3])}. "
        if recent_errors
        else ""
    )

    agent_specs: list[dict[str, Any]] = [
        {
            "role": "cf-reviewer (Dual-Axis Audit)",
            "type_name": "self",
            "model": "pro",
            "prompt": (
                f"Perform an independent decoupled cf-eval + invariant review of '{validated['target_dir']}'. "
                f"{spec_note}{error_note}"
                "Inspect git diff, security/performance invariants, and test honesty. "
                "Return strict JSON via finish."
            ),
            "schema": review_schema,
        },
        {
            "role": "cf-tester (Verification)",
            "type_name": "self",
            "model": "inherit",
            "prompt": (
                f"Run verification command `{validated['verify_cmd']}` in `{validated['target_dir']}` "
                "and report whether all checks pass plus any failure details via finish."
            ),
            "schema": tester_schema,
        },
    ]

    include_browser = bool(validated["run_browser_audit"] and validated["preview_url"])
    if include_browser:
        browser_schema = {
            "type": "object",
            "required": [
                "passed",
                "viewports_verified",
                "console_errors",
                "overflow_viewports",
                "summary",
            ],
            "properties": {
                "passed": {"type": "boolean"},
                "viewports_verified": {"type": "array", "items": {"type": "integer"}},
                "console_errors": {"type": "array", "items": {"type": "string"}},
                "overflow_viewports": {"type": "array", "items": {"type": "integer"}},
                "summary": {"type": "string"},
            },
        }
        agent_specs.append(
            {
                "role": "browser (375/768/1440px Audit)",
                "type_name": "self",
                "model": "flash",
                "prompt": (
                    f"Audit {validated['preview_url']} across 375px, 768px, and 1440px viewports. "
                    "Verify zero horizontal overflow, zero console/network errors, and WCAG 2.1 AA states. "
                    "Return JSON via finish."
                ),
                "schema": browser_schema,
            }
        )

    assert len(agent_specs) <= 3, "QA Gate concurrency capped at 3 agents"

    try:
        results = await parallel(agent_specs, lambda spec: agent(**spec))
    except Exception as exc:
        if getattr(exc, "denied", False):
            log(f"QA agent call denied by policy: {getattr(exc, 'message', exc)}")
            design_extra = design_res if isinstance(design_res, dict) else {}
            verdict = {
                "verdict": "BLOCK",
                "blocking_defects": _clean_str_list(
                    [f"Automated QA tool/agent denied: {getattr(exc, 'message', exc)}"]
                    + list(design_extra.get("blocking", []))
                ),
                "non_blocking": _clean_str_list(design_extra.get("non_blocking", [])),
                "checks_passed": False,
                "viewports_verified": [],
                "answerability_statement": "QA Gate BLOCKED because a required non-interactive permission was denied.",
            }
            print(json.dumps(verdict))
            return verdict
        raise

    review_res = results[0] if len(results) > 0 else {}
    tester_res = results[1] if len(results) > 1 else {}
    browser_res = results[2] if include_browser and len(results) > 2 else None

    phase("Verdict Synthesis")
    verdict_obj = synthesize_qa_verdict(
        review_res,
        tester_res,
        browser_res,
        validated,
        design_res,
        visual_assets_res,
        a11y_res,
        mwg_res,
    )
    log(json.dumps(verdict_obj))
    print(json.dumps(verdict_obj))
    return verdict_obj


await run_qa_gate(args)  # noqa: F704
