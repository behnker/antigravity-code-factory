#!/usr/bin/env python3
"""Enterprise Code Factory v3.2.0 — Budget-Capped Headless CI Runner.

Pure Python 3 stdlib wrapper around `agy -p --output-format stream-json --sandbox`
that enforces deterministic client-side circuit breakers (turns, wall-clock seconds,
and estimated USD spend), strict fail-closed JSON verdict validation, secret/ANSI
redaction, JUnit XML output (via xml.etree.ElementTree), and SARIF 2.1.0 output.

Exit Codes:
  0 (EXIT_SHIP)        - Valid verdict == "SHIP" with zero "error" defects within caps
  1 (EXIT_BLOCK)       - Valid verdict == "BLOCK" (or "SHIP" downgraded due to error defect)
  2 (EXIT_INVALID)     - Invalid CLI args, unsafe path, or malformed/missing JSON verdict
  3 (EXIT_MAX_TURNS)   - Counted step_update turns exceeded --max-turns
  4 (EXIT_TIMEOUT)     - Wall-clock seconds exceeded --max-seconds
  5 (EXIT_MAX_BUDGET)  - Estimated USD spend exceeded --max-budget-usd
  6 (EXIT_PROCESS_ERR) - agy binary missing, non-zero crash without verdict, or broken stream
"""

from __future__ import annotations

import argparse
import codecs
from dataclasses import dataclass, field
import json
import math
import os
import pathlib
import posixpath
import re
import selectors
import signal
import subprocess
import sys
import time
from typing import Any, Callable
import xml.etree.ElementTree as ET

RUNNER_NAME = "code-factory-ci-runner"
RUNNER_VERSION = "3.2.0"
SARIF_SCHEMA_URL = "https://json.schemastore.org/sarif-2.1.0.json"
SARIF_VERSION = "2.1.0"
INFO_URI = "https://github.com/behnker/antigravity-code-factory"

EXIT_SHIP = 0
EXIT_BLOCK = 1
EXIT_INVALID = 2
EXIT_MAX_TURNS = 3
EXIT_TIMEOUT = 4
EXIT_MAX_BUDGET = 5
EXIT_PROCESS_ERR = 6

MAX_PROMPT_BYTES = 512 * 1024
MAX_PRICING_FILE_BYTES = 128 * 1024
MAX_MOCK_STREAM_BYTES = 8 * 1024 * 1024
MAX_STDERR_TAIL_BYTES = 8192
READ_CHUNK_BYTES = 4096
DEFAULT_GRACE_SECONDS = 2.0

MODEL_SLUG_RE = re.compile(r"\A[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}\Z")
FENCED_JSON_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)
WINDOWS_DRIVE_RE = re.compile(r"\A[A-Za-z]:")

ALLOWED_VERDICTS = frozenset({"SHIP", "BLOCK"})
ALLOWED_SEVERITIES = frozenset({"error", "warning", "note"})
FORBIDDEN_CLI_FLAGS = frozenset(
    {
        "--dangerously-skip-permissions",
        "--yolo",
    }
)

# Exact mirror of hooks/hook_state.py ANSI_ESCAPE_RE & SECRET_REDACTION_PATTERNS
# kept self-contained so scripts/cf-ci-runner.py runs standalone in CI repos.
ANSI_ESCAPE_RE = re.compile(
    r"\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))"
)

SECRET_REDACTION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----"
        r"[\s\S]*?"
        r"-----END\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----"
    ),
    re.compile(r"-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}\b"),
    re.compile(r"\b[sr]k_live_[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b"),
    re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b"),
    re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b", re.IGNORECASE),
    re.compile(
        r"\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?)://"
        r"[^:\s\"'`/]+:[^@\s\"'`]+@[^\s\"'`]+",
        re.IGNORECASE,
    ),
)

DEFAULT_PRICING_USD_PER_1M: dict[str, dict[str, float]] = {
    "gemini-2.5-flash": {
        "input": 0.15,
        "cacheRead": 0.0375,
        "output": 0.60,
        "thinking": 0.60,
    },
    "gemini-3.8-flash": {
        "input": 0.15,
        "cacheRead": 0.0375,
        "output": 0.60,
        "thinking": 0.60,
    },
    "flash": {
        "input": 0.15,
        "cacheRead": 0.0375,
        "output": 0.60,
        "thinking": 0.60,
    },
    "gemini-2.5-pro": {
        "input": 1.25,
        "cacheRead": 0.3125,
        "output": 10.00,
        "thinking": 10.00,
    },
    "gemini-3.8-pro": {
        "input": 1.25,
        "cacheRead": 0.3125,
        "output": 10.00,
        "thinking": 10.00,
    },
    "gemini-4-neon": {
        "input": 1.25,
        "cacheRead": 0.3125,
        "output": 10.00,
        "thinking": 10.00,
    },
    "pro": {
        "input": 1.25,
        "cacheRead": 0.3125,
        "output": 10.00,
        "thinking": 10.00,
    },
    "default": {
        "input": 1.25,
        "cacheRead": 0.3125,
        "output": 10.00,
        "thinking": 10.00,
    },
}


@dataclass
class TokenUsage:
    """Cumulative token counters tracked from stream-json telemetry."""

    input_tokens: int = 0
    cache_read_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0

    @property
    def total_tokens(self) -> int:
        return (
            self.input_tokens
            + self.cache_read_tokens
            + self.output_tokens
            + self.thinking_tokens
        )

    def to_dict(self) -> dict[str, int]:
        return {
            "input_tokens": self.input_tokens,
            "cache_read_tokens": self.cache_read_tokens,
            "output_tokens": self.output_tokens,
            "thinking_tokens": self.thinking_tokens,
            "total_tokens": self.total_tokens,
        }


@dataclass
class RunOutcome:
    """Complete redacted outcome of a CI runner execution."""

    exit_code: int
    status: str
    model: str
    turns_used: int
    elapsed_seconds: float
    estimated_cost_usd: float
    usage: TokenUsage
    verdict: str | None = None
    summary: str = ""
    defects: list[dict[str, Any]] = field(default_factory=list)
    downgraded_from_ship: bool = False
    breaker_rule_id: str | None = None
    breaker_message: str = ""
    conversation_id: str = ""
    argv: list[str] = field(default_factory=list)


def sanitize_text(text: Any, max_chars: int = 0) -> str:
    """Strip null bytes & ANSI escapes, redact secrets, and optionally bound length."""
    if not isinstance(text, str) or not text:
        return ""
    cleaned = text.replace("\x00", "")
    cleaned = ANSI_ESCAPE_RE.sub("", cleaned)
    for pattern in SECRET_REDACTION_PATTERNS:
        cleaned = pattern.sub("[REDACTED_SECRET]", cleaned)
    cleaned = cleaned.strip()
    if max_chars > 0 and len(cleaned) > max_chars:
        if max_chars <= 3:
            return cleaned[:max_chars]
        return cleaned[: max_chars - 3].rstrip() + "..."
    return cleaned


def validate_cwd(raw_cwd: str) -> pathlib.Path:
    """Validate --cwd canonically, rejecting symlinks and non-directories."""
    if not isinstance(raw_cwd, str) or not raw_cwd.strip() or "\x00" in raw_cwd:
        raise ValueError("Invalid --cwd value.")
    candidate = pathlib.Path(raw_cwd).expanduser()
    if candidate.is_symlink():
        raise ValueError(f"Refusing symlinked --cwd directory: {raw_cwd}")
    if not candidate.exists() or not candidate.is_dir():
        raise ValueError(f"--cwd does not exist or is not a directory: {raw_cwd}")
    resolved = candidate.resolve(strict=True)
    if not resolved.is_dir():
        raise ValueError(f"Resolved --cwd is not a directory: {resolved}")
    return resolved


def validate_readable_file(raw_path: str, label: str, max_bytes: int) -> pathlib.Path:
    """Validate an input file path, rejecting symlinks, non-files, and oversize inputs."""
    if not isinstance(raw_path, str) or not raw_path.strip() or "\x00" in raw_path:
        raise ValueError(f"Invalid {label} path.")
    candidate = pathlib.Path(raw_path).expanduser()
    if candidate.is_symlink():
        raise ValueError(f"Refusing symlinked {label}: {raw_path}")
    if not candidate.exists() or not candidate.is_file():
        raise ValueError(f"{label} does not exist or is not a regular file: {raw_path}")
    resolved = candidate.resolve(strict=True)
    size = resolved.stat().st_size
    if size > max_bytes:
        raise ValueError(f"{label} exceeds maximum allowed size ({max_bytes} bytes).")
    return resolved


def _is_macos_system_root_symlink(path: pathlib.Path) -> bool:
    """Return True only for macOS built-in root compatibility symlinks (/var, /tmp)."""
    if sys.platform != "darwin":
        return False
    if path.parent != pathlib.Path("/") or path.name not in ("var", "tmp"):
        return False
    try:
        return os.readlink(path) == f"private/{path.name}"
    except OSError:
        return False


def _assert_no_symlink_ancestors(candidate: pathlib.Path, label: str) -> None:
    """Reject symlinks on the target or any intermediate ancestor directory."""
    if candidate.is_symlink():
        raise ValueError(f"Refusing to overwrite symlinked {label}: {candidate}")
    for ancestor in candidate.parents:
        if ancestor == pathlib.Path(".") or ancestor == pathlib.Path("/"):
            break
        if ancestor.is_symlink():
            if _is_macos_system_root_symlink(ancestor):
                continue
            raise ValueError(
                f"Refusing symlinked ancestor directory for {label}: {ancestor}"
            )
        if ancestor.exists() and not ancestor.is_dir():
            raise ValueError(
                f"Ancestor path for {label} is not a directory: {ancestor}"
            )


def validate_output_path(raw_path: str, label: str) -> pathlib.Path:
    """Validate an output report path, rejecting target or ancestor symlinks."""
    if not isinstance(raw_path, str) or not raw_path.strip() or "\x00" in raw_path:
        raise ValueError(f"Invalid {label} path.")
    candidate = pathlib.Path(raw_path).expanduser()
    _assert_no_symlink_ancestors(candidate, label)
    if candidate.exists() and candidate.is_dir():
        raise ValueError(f"{label} points to a directory: {raw_path}")
    return candidate


def normalize_relative_artifact_uri(raw_path: Any) -> str:
    """Normalize a SARIF artifactLocation.uri as a safe relative POSIX path.

    Rejects empty values, null bytes, leading slashes, Windows drives, URL schemes,
    and any '..' path traversal segments.
    """
    if not isinstance(raw_path, str):
        raise ValueError("Defect file path must be a string.")
    stripped = raw_path.strip()
    if not stripped or "\x00" in stripped:
        raise ValueError("Defect file path must be non-empty and contain no null bytes.")
    if "://" in stripped or WINDOWS_DRIVE_RE.match(stripped):
        raise ValueError("Defect file path must be relative, not an absolute path or URI.")
    if stripped.startswith("/") or stripped.startswith("\\"):
        raise ValueError("Defect file path must not start with a leading slash.")

    posix_candidate = stripped.replace("\\", "/")
    raw_segments = [seg for seg in posix_candidate.split("/") if seg != ""]
    if not raw_segments or any(seg == ".." for seg in raw_segments):
        raise ValueError("Defect file path contains forbidden '..' traversal segment.")

    normalized = posixpath.normpath(posix_candidate)
    if (
        not normalized
        or normalized in (".", "..")
        or normalized.startswith("/")
        or normalized.startswith("../")
        or "/../" in f"/{normalized}/"
    ):
        raise ValueError("Defect file path failed relative POSIX normalization.")
    return normalized


def load_pricing_table(pricing_json_path: str | None) -> dict[str, dict[str, float]]:
    """Load default pricing table merged with optional validated --pricing-json overrides."""
    table = {key: dict(rates) for key, rates in DEFAULT_PRICING_USD_PER_1M.items()}
    if not pricing_json_path:
        return table

    resolved = validate_readable_file(
        pricing_json_path, "--pricing-json", MAX_PRICING_FILE_BYTES
    )
    try:
        parsed = json.loads(resolved.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, ValueError) as exc:
        raise ValueError(f"Malformed --pricing-json file: {exc}") from exc

    if not isinstance(parsed, dict) or not parsed:
        raise ValueError("--pricing-json must contain a non-empty JSON object.")

    required_keys = ("input", "cacheRead", "output", "thinking")
    for prefix, rates in parsed.items():
        if not isinstance(prefix, str) or not prefix.strip() or not isinstance(rates, dict):
            raise ValueError(f"Invalid pricing entry for model prefix: {prefix!r}")
        validated_rates: dict[str, float] = {}
        for rate_key in required_keys:
            val = rates.get(rate_key)
            if (
                isinstance(val, bool)
                or not isinstance(val, (int, float))
                or not math.isfinite(float(val))
                or float(val) < 0.0
            ):
                raise ValueError(
                    f"Pricing rate '{rate_key}' for '{prefix}' must be a finite number >= 0."
                )
            validated_rates[rate_key] = float(val)
        table[prefix.strip().lower()] = validated_rates
    return table


def resolve_pricing_rates(
    model: str | None, pricing_table: dict[str, dict[str, float]]
) -> dict[str, float]:
    """Deterministically resolve USD-per-1M rates for a model slug."""
    normalized = (model or "").strip().lower()
    if normalized:
        if normalized in pricing_table:
            return pricing_table[normalized]
        prefix_matches = [
            key
            for key in pricing_table
            if key != "default" and normalized.startswith(key)
        ]
        if prefix_matches:
            best = max(prefix_matches, key=len)
            return pricing_table[best]
        if "flash" in normalized and "flash" in pricing_table:
            return pricing_table["flash"]
        if "pro" in normalized and "pro" in pricing_table:
            return pricing_table["pro"]
    return pricing_table.get("default", DEFAULT_PRICING_USD_PER_1M["default"])


def calculate_cost_usd(usage: TokenUsage, rates: dict[str, float]) -> float:
    """Compute exact deterministic USD cost from token counts and per-1M rates."""
    uncached_input = max(0, usage.input_tokens - usage.cache_read_tokens)
    cost = (
        uncached_input * rates["input"]
        + usage.cache_read_tokens * rates["cacheRead"]
        + usage.output_tokens * rates["output"]
        + usage.thinking_tokens * rates["thinking"]
    ) / 1_000_000.0
    return max(0.0, cost)


def build_agy_argv(
    prompt_text: str,
    max_seconds: int,
    model: str | None = None,
    agy_bin: str = "agy",
) -> list[str]:
    """Construct and validate the exact sandboxed `agy -p` argv list."""
    if not isinstance(prompt_text, str) or "\x00" in prompt_text:
        raise ValueError("Prompt text must be a valid string without null bytes.")
    stripped_prompt = prompt_text.strip()
    if stripped_prompt in FORBIDDEN_CLI_FLAGS:
        raise ValueError("Forbidden CLI flag detected in prompt argument.")
    if not isinstance(max_seconds, int) or isinstance(max_seconds, bool) or max_seconds < 1:
        raise ValueError("--max-seconds must be a positive integer.")

    argv = [
        agy_bin,
        "-p",
        prompt_text,
        "--output-format",
        "stream-json",
        "--sandbox",
        "--print-timeout",
        f"{max_seconds}s",
    ]
    if model is not None:
        if not isinstance(model, str) or not MODEL_SLUG_RE.match(model):
            raise ValueError(f"Invalid --model slug: {model!r}")
        argv.extend(["--model", model])

    validate_agy_argv(argv)
    return argv


def validate_agy_argv(argv: list[str]) -> None:
    """Enforce hard security invariants on the child `agy` argv vector."""
    if not argv or len(argv) < 6:
        raise ValueError("Incomplete agy argv.")
    # Inspect flag positions (skip argv[0] binary and argv[2] prompt payload).
    flag_tokens = [tok for idx, tok in enumerate(argv) if idx not in (0, 2)]
    for forbidden in FORBIDDEN_CLI_FLAGS:
        if forbidden in flag_tokens:
            raise ValueError(f"Forbidden flag in agy argv: {forbidden}")
    if "--sandbox" not in flag_tokens:
        raise ValueError("Missing mandatory --sandbox flag in agy argv.")
    try:
        fmt_idx = argv.index("--output-format")
    except ValueError as exc:
        raise ValueError("Missing mandatory --output-format stream-json in agy argv.") from exc
    if fmt_idx + 1 >= len(argv) or argv[fmt_idx + 1] != "stream-json":
        raise ValueError("--output-format must be set to stream-json.")


def _non_negative_int(raw: Any) -> int:
    if isinstance(raw, bool) or not isinstance(raw, int) or raw < 0:
        return 0
    return raw


def _apply_usage_event(
    usage: TokenUsage,
    event: dict[str, Any],
    *,
    is_result: bool,
) -> None:
    """Update cumulative TokenUsage from a stream-json event."""
    delta = event.get("usage_delta")
    if isinstance(delta, dict):
        usage.input_tokens += _non_negative_int(delta.get("input_tokens"))
        usage.cache_read_tokens += _non_negative_int(delta.get("cache_read_tokens"))
        usage.output_tokens += _non_negative_int(delta.get("output_tokens"))
        usage.thinking_tokens += _non_negative_int(delta.get("thinking_tokens"))
        return

    raw_usage = event.get("usage")
    if not isinstance(raw_usage, dict):
        return

    in_tok = _non_negative_int(raw_usage.get("input_tokens"))
    cache_tok = _non_negative_int(raw_usage.get("cache_read_tokens"))
    out_tok = _non_negative_int(raw_usage.get("output_tokens"))
    think_tok = _non_negative_int(raw_usage.get("thinking_tokens"))

    if is_result or event.get("usage_mode") == "cumulative":
        usage.input_tokens = max(usage.input_tokens, in_tok)
        usage.cache_read_tokens = max(usage.cache_read_tokens, cache_tok)
        usage.output_tokens = max(usage.output_tokens, out_tok)
        usage.thinking_tokens = max(usage.thinking_tokens, think_tok)
    else:
        usage.input_tokens += in_tok
        usage.cache_read_tokens += cache_tok
        usage.output_tokens += out_tok
        usage.thinking_tokens += think_tok


def extract_verdict_json(raw_response: Any) -> dict[str, Any]:
    """Extract a JSON object from result.response (dict, raw JSON, or fenced JSON)."""
    if isinstance(raw_response, dict):
        return raw_response
    if not isinstance(raw_response, str) or not raw_response.strip():
        raise ValueError("Missing or empty result response payload.")

    stripped = raw_response.strip()
    try:
        parsed = json.loads(stripped)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    matches = FENCED_JSON_RE.findall(stripped)
    for block in reversed(matches):
        candidate = block.strip()
        if not candidate:
            continue
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue

    raise ValueError("Result response did not contain a valid JSON verdict object.")


def validate_and_sanitize_verdict(
    payload: Any,
) -> tuple[str, str, list[dict[str, Any]], bool]:
    """Strictly validate verdict JSON, redact secrets, and enforce fail-closed downgrade.

    Returns (effective_verdict, sanitized_summary, sanitized_defects, downgraded_from_ship).
    """
    if not isinstance(payload, dict):
        raise ValueError("Verdict payload must be a JSON object.")

    raw_verdict = payload.get("verdict")
    if not isinstance(raw_verdict, str) or raw_verdict not in ALLOWED_VERDICTS:
        raise ValueError("Verdict field must be exact string 'SHIP' or 'BLOCK'.")

    raw_summary = payload.get("summary")
    if not isinstance(raw_summary, str) or not raw_summary.strip():
        raise ValueError("Summary field must be a non-empty string (1..1000 chars).")
    summary = sanitize_text(raw_summary)
    if not summary or len(summary) > 1000:
        raise ValueError("Summary length must be within 1..1000 characters.")

    raw_defects = payload.get("defects")
    if not isinstance(raw_defects, list):
        raise ValueError("Defects field must be a JSON array.")

    sanitized_defects: list[dict[str, Any]] = []
    has_error_defect = False

    for idx, item in enumerate(raw_defects):
        if not isinstance(item, dict):
            raise ValueError(f"Defect at index {idx} must be a JSON object.")

        defect_id = item.get("id")
        if not isinstance(defect_id, str) or not defect_id.strip():
            raise ValueError(f"Defect[{idx}].id must be a non-empty string.")
        clean_id = sanitize_text(defect_id)
        if not clean_id or len(clean_id) > 64:
            raise ValueError(f"Defect[{idx}].id length must be 1..64 characters.")

        rule_id = item.get("ruleId")
        if not isinstance(rule_id, str) or not rule_id.strip():
            raise ValueError(f"Defect[{idx}].ruleId must be a non-empty string.")
        clean_rule = sanitize_text(rule_id)
        if not clean_rule or len(clean_rule) > 64:
            raise ValueError(f"Defect[{idx}].ruleId length must be 1..64 characters.")

        severity = item.get("severity")
        if not isinstance(severity, str) or severity not in ALLOWED_SEVERITIES:
            raise ValueError(
                f"Defect[{idx}].severity must be one of 'error', 'warning', 'note'."
            )
        if severity == "error":
            has_error_defect = True

        title = item.get("title")
        if not isinstance(title, str) or not title.strip():
            raise ValueError(f"Defect[{idx}].title must be a non-empty string.")
        clean_title = sanitize_text(title)
        if not clean_title or len(clean_title) > 160:
            raise ValueError(f"Defect[{idx}].title length must be 1..160 characters.")

        message = item.get("message")
        if not isinstance(message, str) or not message.strip():
            raise ValueError(f"Defect[{idx}].message must be a non-empty string.")
        clean_message = sanitize_text(message)
        if not clean_message or len(clean_message) > 1000:
            raise ValueError(f"Defect[{idx}].message length must be 1..1000 characters.")

        normalized_file = normalize_relative_artifact_uri(item.get("file"))

        line_val = item.get("line")
        clean_line: int | None = None
        if line_val is not None:
            if isinstance(line_val, bool) or not isinstance(line_val, int) or line_val < 1:
                raise ValueError(f"Defect[{idx}].line must be an integer >= 1.")
            clean_line = line_val

        end_line_val = item.get("endLine")
        clean_end_line: int | None = None
        if end_line_val is not None:
            if (
                isinstance(end_line_val, bool)
                or not isinstance(end_line_val, int)
                or end_line_val < 1
            ):
                raise ValueError(f"Defect[{idx}].endLine must be an integer >= 1.")
            if clean_line is not None and end_line_val < clean_line:
                raise ValueError(f"Defect[{idx}].endLine must be >= line.")
            clean_end_line = end_line_val

        defect_record: dict[str, Any] = {
            "id": clean_id,
            "ruleId": clean_rule,
            "severity": severity,
            "title": clean_title,
            "message": clean_message,
            "file": normalized_file,
        }
        if clean_line is not None:
            defect_record["line"] = clean_line
        if clean_end_line is not None:
            defect_record["endLine"] = clean_end_line
        sanitized_defects.append(defect_record)

    downgraded = False
    effective_verdict = raw_verdict
    if raw_verdict == "SHIP" and has_error_defect:
        effective_verdict = "BLOCK"
        downgraded = True
        summary = sanitize_text(
            f"{summary} [Downgraded SHIP -> BLOCK: error-severity defects present]",
            max_chars=1000,
        )

    return effective_verdict, summary, sanitized_defects, downgraded


def build_sarif_report(outcome: RunOutcome) -> dict[str, Any]:
    """Build a SARIF 2.1.0 compliant report dict with normalized relative URIs."""
    rules_by_id: dict[str, dict[str, Any]] = {}
    results: list[dict[str, Any]] = []

    for defect in outcome.defects:
        rule_id = sanitize_text(defect["ruleId"], max_chars=64)
        severity = defect["severity"]
        title = sanitize_text(defect["title"], max_chars=160)
        message = sanitize_text(defect["message"], max_chars=1000)
        artifact_uri = normalize_relative_artifact_uri(defect["file"])

        if rule_id not in rules_by_id:
            rules_by_id[rule_id] = {
                "id": rule_id,
                "shortDescription": {"text": title},
                "defaultConfiguration": {"level": severity},
            }

        physical_location: dict[str, Any] = {
            "artifactLocation": {"uri": artifact_uri},
        }
        line = defect.get("line")
        end_line = defect.get("endLine")
        if isinstance(line, int) and not isinstance(line, bool) and line >= 1:
            region: dict[str, int] = {"startLine": line}
            if isinstance(end_line, int) and not isinstance(end_line, bool) and end_line >= line:
                region["endLine"] = end_line
            physical_location["region"] = region

        results.append(
            {
                "ruleId": rule_id,
                "level": severity,
                "message": {"text": f"{title}: {message}"},
                "locations": [{"physicalLocation": physical_location}],
            }
        )

    if outcome.breaker_rule_id:
        b_rule = sanitize_text(outcome.breaker_rule_id, max_chars=64)
        b_msg = sanitize_text(
            outcome.breaker_message or outcome.summary or outcome.status,
            max_chars=1000,
        )
        if b_rule not in rules_by_id:
            rules_by_id[b_rule] = {
                "id": b_rule,
                "shortDescription": {"text": f"CI gate failure ({b_rule})"},
                "defaultConfiguration": {"level": "error"},
            }
        results.append(
            {
                "ruleId": b_rule,
                "level": "error",
                "message": {"text": b_msg},
            }
        )

    return {
        "$schema": SARIF_SCHEMA_URL,
        "version": SARIF_VERSION,
        "runs": [
            {
                "tool": {
                    "driver": {
                        "name": RUNNER_NAME,
                        "semanticVersion": RUNNER_VERSION,
                        "informationUri": INFO_URI,
                        "rules": list(rules_by_id.values()),
                    }
                },
                "results": results,
            }
        ],
    }


def build_junit_xml(outcome: RunOutcome) -> bytes:
    """Build JUnit XML strictly via xml.etree.ElementTree (zero string interpolation)."""
    testsuites = ET.Element("testsuites")
    testsuite = ET.SubElement(
        testsuites,
        "testsuite",
        {
            "name": "code-factory-ci-gate",
            "time": f"{outcome.elapsed_seconds:.3f}",
        },
    )

    tests_count = 0
    failures_count = 0
    errors_count = 0

    # Testcase 1: verdict schema & status
    tests_count += 1
    tc_verdict = ET.SubElement(
        testsuite,
        "testcase",
        {
            "classname": "code-factory.ci",
            "name": "verdict-schema-and-status",
            "time": f"{outcome.elapsed_seconds:.3f}",
        },
    )
    if outcome.exit_code == EXIT_BLOCK:
        failures_count += 1
        fail_el = ET.SubElement(
            tc_verdict,
            "failure",
            {
                "type": "BLOCK",
                "message": sanitize_text(
                    outcome.summary or "Gate returned BLOCK verdict.", max_chars=500
                ),
            },
        )
        fail_el.text = sanitize_text(outcome.summary, max_chars=1000)
    elif outcome.exit_code == EXIT_INVALID:
        failures_count += 1
        fail_el = ET.SubElement(
            tc_verdict,
            "failure",
            {
                "type": "INVALID_VERDICT",
                "message": sanitize_text(
                    outcome.breaker_message or outcome.summary or "Malformed or missing verdict.",
                    max_chars=500,
                ),
            },
        )
        fail_el.text = sanitize_text(
            outcome.breaker_message or outcome.summary, max_chars=1000
        )
    elif outcome.exit_code == EXIT_PROCESS_ERR:
        errors_count += 1
        err_el = ET.SubElement(
            tc_verdict,
            "error",
            {
                "type": "PROCESS_ERROR",
                "message": sanitize_text(
                    outcome.breaker_message or outcome.summary or "Child process error.",
                    max_chars=500,
                ),
            },
        )
        err_el.text = sanitize_text(
            outcome.breaker_message or outcome.summary, max_chars=1000
        )

    # Testcase 2: circuit breaker turns / budget / timeout
    tests_count += 1
    tc_breaker = ET.SubElement(
        testsuite,
        "testcase",
        {
            "classname": "code-factory.ci",
            "name": "circuit-breaker-turns-budget-time",
            "time": f"{outcome.elapsed_seconds:.3f}",
        },
    )
    if outcome.exit_code in (EXIT_MAX_TURNS, EXIT_TIMEOUT, EXIT_MAX_BUDGET):
        errors_count += 1
        err_el = ET.SubElement(
            tc_breaker,
            "error",
            {
                "type": sanitize_text(outcome.breaker_rule_id or "CF-CI-BREAKER", max_chars=64),
                "message": sanitize_text(
                    outcome.breaker_message or "Circuit breaker tripped.", max_chars=500
                ),
            },
        )
        err_el.text = sanitize_text(outcome.breaker_message, max_chars=1000)

    # Defect testcases or passing summary
    if outcome.defects:
        for defect in outcome.defects:
            tests_count += 1
            defect_name = sanitize_text(f"{defect['id']}:{defect['ruleId']}", max_chars=128)
            tc_defect = ET.SubElement(
                testsuite,
                "testcase",
                {
                    "classname": "code-factory.defects",
                    "name": defect_name,
                },
            )
            loc_suffix = (
                f" ({defect['file']}:{defect['line']})"
                if defect.get("line")
                else f" ({defect['file']})"
            )
            if defect["severity"] == "error" or outcome.exit_code == EXIT_BLOCK:
                failures_count += 1
                f_el = ET.SubElement(
                    tc_defect,
                    "failure",
                    {
                        "type": sanitize_text(defect["ruleId"], max_chars=64),
                        "message": sanitize_text(
                            f"{defect['title']}{loc_suffix}", max_chars=500
                        ),
                    },
                )
                f_el.text = sanitize_text(defect["message"], max_chars=1000)
            else:
                out_el = ET.SubElement(tc_defect, "system-out")
                out_el.text = sanitize_text(
                    f"[{defect['severity']}] {defect['title']}{loc_suffix}: {defect['message']}",
                    max_chars=1000,
                )
    elif outcome.exit_code == EXIT_SHIP:
        tests_count += 1
        tc_pass = ET.SubElement(
            testsuite,
            "testcase",
            {
                "classname": "code-factory.defects",
                "name": "defects-summary",
            },
        )
        out_el = ET.SubElement(tc_pass, "system-out")
        out_el.text = sanitize_text(outcome.summary or "SHIP: 0 defects", max_chars=1000)

    testsuite.set("tests", str(tests_count))
    testsuite.set("failures", str(failures_count))
    testsuite.set("errors", str(errors_count))
    testsuites.set("tests", str(tests_count))
    testsuites.set("failures", str(failures_count))
    testsuites.set("errors", str(errors_count))
    testsuites.set("time", f"{outcome.elapsed_seconds:.3f}")

    return ET.tostring(testsuites, encoding="utf-8", xml_declaration=True) + b"\n"


def build_verdict_artifact(outcome: RunOutcome) -> dict[str, Any]:
    """Build the redacted JSON artifact for --verdict-json / --verdict-out."""
    return {
        "runner": RUNNER_NAME,
        "version": RUNNER_VERSION,
        "exitCode": outcome.exit_code,
        "status": outcome.status,
        "verdict": outcome.verdict,
        "downgradedFromShip": outcome.downgraded_from_ship,
        "summary": sanitize_text(outcome.summary, max_chars=1000),
        "defects": outcome.defects,
        "metrics": {
            "model": outcome.model,
            "turnsUsed": outcome.turns_used,
            "elapsedSeconds": round(outcome.elapsed_seconds, 4),
            "estimatedCostUsd": round(outcome.estimated_cost_usd, 6),
            "usage": outcome.usage.to_dict(),
        },
        "breaker": (
            {
                "ruleId": outcome.breaker_rule_id,
                "message": sanitize_text(outcome.breaker_message, max_chars=1000),
            }
            if outcome.breaker_rule_id
            else None
        ),
        "conversationId": sanitize_text(outcome.conversation_id, max_chars=128),
    }


def _write_bytes_safe(path: pathlib.Path, data: bytes) -> None:
    _assert_no_symlink_ancestors(path, "output path")
    if path.parent and not path.parent.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def write_reports(
    outcome: RunOutcome,
    *,
    junit_path: pathlib.Path | None = None,
    sarif_path: pathlib.Path | None = None,
    verdict_path: pathlib.Path | None = None,
) -> None:
    """Persist JUnit XML, SARIF 2.1.0, and verdict JSON artifacts if requested."""
    if junit_path is not None:
        _write_bytes_safe(junit_path, build_junit_xml(outcome))
    if sarif_path is not None:
        sarif_doc = build_sarif_report(outcome)
        _write_bytes_safe(
            sarif_path, (json.dumps(sarif_doc, indent=2) + "\n").encode("utf-8")
        )
    if verdict_path is not None:
        verdict_doc = build_verdict_artifact(outcome)
        _write_bytes_safe(
            verdict_path, (json.dumps(verdict_doc, indent=2) + "\n").encode("utf-8")
        )


def terminate_process_group(
    proc: subprocess.Popen[Any], grace_seconds: float = DEFAULT_GRACE_SECONDS
) -> None:
    """Cleanly terminate a spawned child process group (SIGTERM -> grace -> SIGKILL)."""
    if proc.poll() is not None:
        return
    try:
        if os.name == "posix":
            os.killpg(proc.pid, signal.SIGTERM)
        else:
            proc.terminate()
    except OSError:
        try:
            proc.terminate()
        except OSError:
            pass

    try:
        proc.wait(timeout=max(0.05, grace_seconds))
        return
    except subprocess.TimeoutExpired:
        pass

    try:
        if os.name == "posix":
            os.killpg(proc.pid, signal.SIGKILL)
        else:
            proc.kill()
    except OSError:
        try:
            proc.kill()
        except OSError:
            pass

    try:
        proc.wait(timeout=2.0)
    except subprocess.TimeoutExpired:
        pass


class StreamEvaluator:
    """Stateful NDJSON stream processor enforcing turn, timeout, and USD circuit breakers."""

    def __init__(
        self,
        *,
        model: str | None,
        max_turns: int,
        max_seconds: int,
        max_budget_usd: float,
        pricing_table: dict[str, dict[str, float]],
        start_time: float,
        argv: list[str],
    ) -> None:
        self.model = model or "default"
        self.max_turns = max_turns
        self.max_seconds = max_seconds
        self.max_budget_usd = max_budget_usd
        self.pricing_table = pricing_table
        self.start_time = start_time
        self.argv = list(argv)

        self.usage = TokenUsage()
        self.seen_step_indices: set[int] = set()
        self.unindexed_steps = 0
        self.conversation_id = ""
        self.result_event: dict[str, Any] | None = None
        self.max_simulated_elapsed = 0.0
        self.malformed_lines = 0

    @property
    def turns_used(self) -> int:
        return len(self.seen_step_indices) + self.unindexed_steps

    def current_cost_usd(self) -> float:
        rates = resolve_pricing_rates(self.model, self.pricing_table)
        return calculate_cost_usd(self.usage, rates)

    def current_elapsed(self, now: float) -> float:
        return max(max(0.0, now - self.start_time), self.max_simulated_elapsed)

    def check_breakers(self, now: float) -> RunOutcome | None:
        elapsed = self.current_elapsed(now)
        cost = self.current_cost_usd()
        if elapsed > float(self.max_seconds):
            msg = (
                f"Circuit breaker tripped: elapsed {elapsed:.2f}s exceeded "
                f"--max-seconds {self.max_seconds}s."
            )
            return RunOutcome(
                exit_code=EXIT_TIMEOUT,
                status="TIMEOUT",
                model=self.model,
                turns_used=self.turns_used,
                elapsed_seconds=elapsed,
                estimated_cost_usd=cost,
                usage=self.usage,
                summary=msg,
                breaker_rule_id="CF-CI-TIMEOUT",
                breaker_message=msg,
                conversation_id=self.conversation_id,
                argv=self.argv,
            )
        if self.turns_used > self.max_turns:
            msg = (
                f"Circuit breaker tripped: turns {self.turns_used} exceeded "
                f"--max-turns {self.max_turns}."
            )
            return RunOutcome(
                exit_code=EXIT_MAX_TURNS,
                status="MAX_TURNS",
                model=self.model,
                turns_used=self.turns_used,
                elapsed_seconds=elapsed,
                estimated_cost_usd=cost,
                usage=self.usage,
                summary=msg,
                breaker_rule_id="CF-CI-TURNS",
                breaker_message=msg,
                conversation_id=self.conversation_id,
                argv=self.argv,
            )
        if cost > self.max_budget_usd:
            msg = (
                f"Circuit breaker tripped: estimated cost ${cost:.4f} exceeded "
                f"--max-budget-usd ${self.max_budget_usd:.4f} (model={self.model})."
            )
            return RunOutcome(
                exit_code=EXIT_MAX_BUDGET,
                status="MAX_BUDGET",
                model=self.model,
                turns_used=self.turns_used,
                elapsed_seconds=elapsed,
                estimated_cost_usd=cost,
                usage=self.usage,
                summary=msg,
                breaker_rule_id="CF-CI-BUDGET",
                breaker_message=msg,
                conversation_id=self.conversation_id,
                argv=self.argv,
            )
        return None

    def process_line(
        self, raw_line: str, now: float, *, allow_simulated_elapsed: bool = False
    ) -> RunOutcome | None:
        stripped = raw_line.strip()
        if not stripped:
            return self.check_breakers(now)

        try:
            event = json.loads(stripped)
        except json.JSONDecodeError:
            self.malformed_lines += 1
            return self.check_breakers(now)

        if not isinstance(event, dict):
            self.malformed_lines += 1
            return self.check_breakers(now)

        if allow_simulated_elapsed:
            sim_elapsed = event.get("elapsed_seconds")
            if (
                not isinstance(sim_elapsed, bool)
                and isinstance(sim_elapsed, (int, float))
                and math.isfinite(float(sim_elapsed))
                and float(sim_elapsed) >= 0.0
            ):
                self.max_simulated_elapsed = max(
                    self.max_simulated_elapsed, float(sim_elapsed)
                )

        ev_type = str(event.get("type") or event.get("event") or "").strip().lower()
        if ev_type == "init" or "init" in event:
            cid = event.get("conversation_id")
            if isinstance(cid, str) and cid.strip():
                self.conversation_id = sanitize_text(cid, max_chars=128)
            ev_model = event.get("model")
            if (
                self.model == "default"
                and isinstance(ev_model, str)
                and MODEL_SLUG_RE.match(ev_model)
            ):
                self.model = ev_model
            _apply_usage_event(self.usage, event, is_result=False)
        elif ev_type == "step_update":
            step_idx = event.get("step_index")
            if step_idx is None:
                step_idx = event.get("turn")
            if isinstance(step_idx, int) and not isinstance(step_idx, bool) and step_idx >= 0:
                self.seen_step_indices.add(step_idx)
            else:
                self.unindexed_steps += 1
            _apply_usage_event(self.usage, event, is_result=False)
        elif ev_type == "result":
            _apply_usage_event(self.usage, event, is_result=True)
            self.result_event = event
        else:
            _apply_usage_event(self.usage, event, is_result=False)

        return self.check_breakers(now)

    def finalize(
        self,
        now: float,
        *,
        child_returncode: int | None = None,
        stderr_snippet: str = "",
    ) -> RunOutcome:
        tripped = self.check_breakers(now)
        if tripped is not None:
            return tripped

        elapsed = self.current_elapsed(now)
        cost = self.current_cost_usd()

        if self.result_event is None:
            if child_returncode is not None and child_returncode != 0:
                msg = sanitize_text(
                    f"agy exited with code {child_returncode} without emitting a result event."
                    + (f" stderr: {stderr_snippet}" if stderr_snippet else ""),
                    max_chars=1000,
                )
                return RunOutcome(
                    exit_code=EXIT_PROCESS_ERR,
                    status="PROCESS_ERROR",
                    model=self.model,
                    turns_used=self.turns_used,
                    elapsed_seconds=elapsed,
                    estimated_cost_usd=cost,
                    usage=self.usage,
                    summary=msg,
                    breaker_rule_id="CF-CI-PROCESS-ERROR",
                    breaker_message=msg,
                    conversation_id=self.conversation_id,
                    argv=self.argv,
                )
            msg = "Missing final result event in stream-json output (fail closed)."
            return RunOutcome(
                exit_code=EXIT_INVALID,
                status="INVALID_VERDICT",
                model=self.model,
                turns_used=self.turns_used,
                elapsed_seconds=elapsed,
                estimated_cost_usd=cost,
                usage=self.usage,
                summary=msg,
                breaker_rule_id="CF-CI-VERDICT-INVALID",
                breaker_message=msg,
                conversation_id=self.conversation_id,
                argv=self.argv,
            )

        raw_response = self.result_event.get("response")
        try:
            verdict_obj = extract_verdict_json(raw_response)
            effective_verdict, summary, defects, downgraded = validate_and_sanitize_verdict(
                verdict_obj
            )
        except ValueError as exc:
            msg = sanitize_text(f"Invalid verdict JSON (fail closed): {exc}", max_chars=1000)
            return RunOutcome(
                exit_code=EXIT_INVALID,
                status="INVALID_VERDICT",
                model=self.model,
                turns_used=self.turns_used,
                elapsed_seconds=elapsed,
                estimated_cost_usd=cost,
                usage=self.usage,
                summary=msg,
                breaker_rule_id="CF-CI-VERDICT-INVALID",
                breaker_message=msg,
                conversation_id=self.conversation_id,
                argv=self.argv,
            )

        exit_code = EXIT_SHIP if effective_verdict == "SHIP" else EXIT_BLOCK
        return RunOutcome(
            exit_code=exit_code,
            status=effective_verdict,
            model=self.model,
            turns_used=self.turns_used,
            elapsed_seconds=elapsed,
            estimated_cost_usd=cost,
            usage=self.usage,
            verdict=effective_verdict,
            summary=summary,
            defects=defects,
            downgraded_from_ship=downgraded,
            conversation_id=self.conversation_id,
            argv=self.argv,
        )


def execute_mock_stream(
    mock_path: pathlib.Path,
    evaluator: StreamEvaluator,
    *,
    clock: Callable[[], float] = time.monotonic,
) -> RunOutcome:
    """Replay an NDJSON stream file offline through the exact same circuit breakers."""
    with mock_path.open("r", encoding="utf-8", errors="replace") as handle:
        for line in handle:
            tripped = evaluator.process_line(
                line, clock(), allow_simulated_elapsed=True
            )
            if tripped is not None:
                return tripped
    return evaluator.finalize(clock())


def execute_live_stream(
    argv: list[str],
    cwd: pathlib.Path,
    evaluator: StreamEvaluator,
    *,
    clock: Callable[[], float] = time.monotonic,
    grace_seconds: float = DEFAULT_GRACE_SECONDS,
) -> RunOutcome:
    """Spawn `agy -p` with shell=False and stream binary NDJSON with live circuit breakers.

    Uses raw non-blocking binary pipes (`text=False`) with both `stdout` and `stderr`
    registered on `selectors.DefaultSelector()` so:
      1. Multi-line single-flush NDJSON bursts drain every complete line immediately
         (never stalling behind `TextIOWrapper` user-space buffering).
      2. Large child `stderr` output (>64 KiB) is continuously drained into a bounded
         rolling tail so the child process can never deadlock on a full stderr pipe.
    """
    validate_agy_argv(argv)
    child_env = {**os.environ, "DISABLE_TELEMETRY": "1"}
    child_env.pop("DEBUG_MWG_TELEMETRY", None)
    try:
        proc = subprocess.Popen(
            argv,
            shell=False,
            cwd=str(cwd),
            env=child_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=False,
            start_new_session=(os.name == "posix"),
        )
    except FileNotFoundError:
        elapsed = evaluator.current_elapsed(clock())
        msg = sanitize_text(
            f"Required CLI binary not found on PATH: {argv[0]}", max_chars=500
        )
        return RunOutcome(
            exit_code=EXIT_PROCESS_ERR,
            status="PROCESS_ERROR",
            model=evaluator.model,
            turns_used=0,
            elapsed_seconds=elapsed,
            estimated_cost_usd=0.0,
            usage=evaluator.usage,
            summary=msg,
            breaker_rule_id="CF-CI-PROCESS-ERROR",
            breaker_message=msg,
            argv=argv,
        )
    except OSError as exc:
        elapsed = evaluator.current_elapsed(clock())
        msg = sanitize_text(f"Failed to launch child process: {exc}", max_chars=500)
        return RunOutcome(
            exit_code=EXIT_PROCESS_ERR,
            status="PROCESS_ERROR",
            model=evaluator.model,
            turns_used=0,
            elapsed_seconds=elapsed,
            estimated_cost_usd=0.0,
            usage=evaluator.usage,
            summary=msg,
            breaker_rule_id="CF-CI-PROCESS-ERROR",
            breaker_message=msg,
            argv=argv,
        )

    assert proc.stdout is not None
    assert proc.stderr is not None

    stdout_fd = proc.stdout.fileno()
    stderr_fd = proc.stderr.fileno()
    if hasattr(os, "set_blocking"):
        os.set_blocking(stdout_fd, False)
        os.set_blocking(stderr_fd, False)

    selector = selectors.DefaultSelector()
    selector.register(stdout_fd, selectors.EVENT_READ, data="stdout")
    selector.register(stderr_fd, selectors.EVENT_READ, data="stderr")
    open_streams: dict[str, int] = {"stdout": stdout_fd, "stderr": stderr_fd}

    stdout_decoder = codecs.getincrementaldecoder("utf-8")("replace")
    stdout_buf = ""
    stderr_tail = bytearray()
    tripped_outcome: RunOutcome | None = None

    def _drain_stdout_lines(*, final: bool = False) -> RunOutcome | None:
        nonlocal stdout_buf
        while "\n" in stdout_buf:
            line, stdout_buf = stdout_buf.split("\n", 1)
            tripped = evaluator.process_line(line, clock())
            if tripped is not None:
                return tripped
        if final:
            flushed = stdout_decoder.decode(b"", final=True)
            if flushed:
                stdout_buf += flushed
            while "\n" in stdout_buf:
                line, stdout_buf = stdout_buf.split("\n", 1)
                tripped = evaluator.process_line(line, clock())
                if tripped is not None:
                    return tripped
            if stdout_buf.strip():
                remaining_line = stdout_buf
                stdout_buf = ""
                tripped = evaluator.process_line(remaining_line, clock())
                if tripped is not None:
                    return tripped
            stdout_buf = ""
        return None

    try:
        while open_streams:
            now = clock()
            tripped = evaluator.check_breakers(now)
            if tripped is not None:
                tripped_outcome = tripped
                terminate_process_group(proc, grace_seconds=grace_seconds)
                break

            remaining = max(0.01, float(evaluator.max_seconds) - evaluator.current_elapsed(now))
            events = selector.select(timeout=min(0.1, remaining))
            if not events:
                continue

            for key, _ in events:
                stream_name = str(key.data)
                fd = int(key.fileobj)
                while True:
                    try:
                        chunk = os.read(fd, READ_CHUNK_BYTES)
                    except BlockingIOError:
                        break
                    except OSError:
                        chunk = b""

                    if not chunk:
                        try:
                            selector.unregister(fd)
                        except Exception:
                            pass
                        open_streams.pop(stream_name, None)
                        if stream_name == "stdout":
                            tripped = _drain_stdout_lines(final=True)
                            if tripped is not None:
                                tripped_outcome = tripped
                                terminate_process_group(proc, grace_seconds=grace_seconds)
                        break

                    if stream_name == "stdout":
                        stdout_buf += stdout_decoder.decode(chunk, final=False)
                        tripped = _drain_stdout_lines(final=False)
                        if tripped is not None:
                            tripped_outcome = tripped
                            terminate_process_group(proc, grace_seconds=grace_seconds)
                            break
                    else:
                        stderr_tail.extend(chunk)
                        if len(stderr_tail) > MAX_STDERR_TAIL_BYTES:
                            del stderr_tail[:-MAX_STDERR_TAIL_BYTES]

                if tripped_outcome is not None:
                    break
            if tripped_outcome is not None:
                break
    finally:
        for fd in list(open_streams.values()):
            try:
                selector.unregister(fd)
            except Exception:
                pass
        selector.close()
        try:
            proc.stdout.close()
        except OSError:
            pass
        try:
            proc.stderr.close()
        except OSError:
            pass
        if proc.poll() is None:
            terminate_process_group(proc, grace_seconds=grace_seconds)

    if tripped_outcome is not None:
        return tripped_outcome

    stderr_text = bytes(stderr_tail).decode("utf-8", errors="replace")
    returncode = proc.wait(timeout=2.0)
    return evaluator.finalize(
        clock(),
        child_returncode=returncode,
        stderr_snippet=sanitize_text(stderr_text, max_chars=400),
    )


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="cf-ci-runner.py",
        description=(
            "Enterprise Code Factory v3.2.0 budget-capped headless CI runner "
            "for `agy -p --output-format stream-json --sandbox`."
        ),
    )
    prompt_group = parser.add_mutually_exclusive_group()
    prompt_group.add_argument("--prompt", type=str, help="Inline review prompt text.")
    prompt_group.add_argument(
        "--prompt-file", type=str, help="Path to file containing the review prompt."
    )
    parser.add_argument(
        "--cwd", type=str, default=".", help="Workspace working directory (no symlinks)."
    )
    parser.add_argument(
        "--model", type=str, default=None, help="Optional model slug passed to agy."
    )
    parser.add_argument(
        "--max-turns", type=int, default=12, help="Hard cap on step_update turns."
    )
    parser.add_argument(
        "--max-seconds",
        type=int,
        default=300,
        help="Hard cap on wall-clock execution seconds.",
    )
    parser.add_argument(
        "--max-budget-usd",
        type=float,
        default=1.50,
        help="Hard cap on estimated USD spend.",
    )
    parser.add_argument(
        "--pricing-json",
        type=str,
        default=None,
        help="Optional JSON file overriding per-1M token USD pricing.",
    )
    parser.add_argument(
        "--junit", type=str, default=None, help="Output path for JUnit XML report."
    )
    parser.add_argument(
        "--sarif", type=str, default=None, help="Output path for SARIF 2.1.0 report."
    )
    parser.add_argument(
        "--verdict-json",
        "--verdict-out",
        dest="verdict_json",
        type=str,
        default=None,
        help="Output path for redacted verdict & metrics JSON.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate inputs and print exact sandboxed argv without invoking agy.",
    )
    parser.add_argument(
        "--mock-stream",
        type=str,
        default=None,
        help="Offline NDJSON stream file to replay deterministically without agy.",
    )
    return parser


def run_cli(
    argv_in: list[str] | None = None,
    *,
    agy_bin: str = "agy",
    clock: Callable[[], float] = time.monotonic,
) -> int:
    parser = build_arg_parser()
    try:
        args = parser.parse_args(argv_in)
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else EXIT_INVALID
        return EXIT_SHIP if code == 0 else EXIT_INVALID

    try:
        validated_cwd = validate_cwd(args.cwd)
        if args.max_turns < 1:
            raise ValueError("--max-turns must be >= 1.")
        if args.max_seconds < 1:
            raise ValueError("--max-seconds must be >= 1.")
        if (
            not math.isfinite(args.max_budget_usd)
            or args.max_budget_usd <= 0.0
        ):
            raise ValueError("--max-budget-usd must be a finite number > 0.")

        pricing_table = load_pricing_table(args.pricing_json)

        junit_path = (
            validate_output_path(args.junit, "--junit") if args.junit else None
        )
        sarif_path = (
            validate_output_path(args.sarif, "--sarif") if args.sarif else None
        )
        verdict_path = (
            validate_output_path(args.verdict_json, "--verdict-json")
            if args.verdict_json
            else None
        )

        mock_stream_path = (
            validate_readable_file(
                args.mock_stream, "--mock-stream", MAX_MOCK_STREAM_BYTES
            )
            if args.mock_stream
            else None
        )

        if args.prompt_file:
            prompt_file_path = validate_readable_file(
                args.prompt_file, "--prompt-file", MAX_PROMPT_BYTES
            )
            prompt_text = prompt_file_path.read_text(encoding="utf-8")
        elif args.prompt is not None:
            prompt_text = args.prompt
        elif mock_stream_path is not None:
            prompt_text = "mock-stream-replay"
        else:
            raise ValueError("One of --prompt or --prompt-file is required.")

        if not prompt_text.strip():
            raise ValueError("Prompt text must not be empty.")
        if len(prompt_text.encode("utf-8")) > MAX_PROMPT_BYTES:
            raise ValueError(f"Prompt exceeds maximum size ({MAX_PROMPT_BYTES} bytes).")

        child_argv = build_agy_argv(
            prompt_text,
            max_seconds=args.max_seconds,
            model=args.model,
            agy_bin=agy_bin,
        )
    except ValueError as exc:
        err_msg = sanitize_text(str(exc), max_chars=500)
        sys.stderr.write(f"[cf-ci-runner] ERROR: {err_msg}\n")
        return EXIT_INVALID

    if args.dry_run:
        dry_payload = {
            "dryRun": True,
            "runner": RUNNER_NAME,
            "version": RUNNER_VERSION,
            "cwd": str(validated_cwd),
            "argv": child_argv,
            "caps": {
                "maxTurns": args.max_turns,
                "maxSeconds": args.max_seconds,
                "maxBudgetUsd": args.max_budget_usd,
            },
            "model": args.model or "default",
        }
        sys.stdout.write(json.dumps(dry_payload, indent=2) + "\n")
        return EXIT_SHIP

    evaluator = StreamEvaluator(
        model=args.model,
        max_turns=args.max_turns,
        max_seconds=args.max_seconds,
        max_budget_usd=args.max_budget_usd,
        pricing_table=pricing_table,
        start_time=clock(),
        argv=child_argv,
    )

    if mock_stream_path is not None:
        outcome = execute_mock_stream(mock_stream_path, evaluator, clock=clock)
    else:
        outcome = execute_live_stream(
            child_argv, validated_cwd, evaluator, clock=clock
        )

    try:
        write_reports(
            outcome,
            junit_path=junit_path,
            sarif_path=sarif_path,
            verdict_path=verdict_path,
        )
    except (OSError, ValueError) as exc:
        err_msg = sanitize_text(f"Failed writing CI reports: {exc}", max_chars=500)
        sys.stderr.write(f"[cf-ci-runner] ERROR: {err_msg}\n")
        return EXIT_INVALID

    summary_payload = build_verdict_artifact(outcome)
    sys.stdout.write(json.dumps(summary_payload, indent=2) + "\n")
    return outcome.exit_code


def main() -> int:
    return run_cli()


if __name__ == "__main__":
    raise SystemExit(main())
