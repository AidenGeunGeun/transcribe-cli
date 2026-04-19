#!/usr/bin/env python3

import contextlib
import http.cookiejar
import importlib
import io
import json
import os
import sys
import tempfile
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, NoReturn, Optional

EXIT_BRIDGE_UNAVAILABLE = 2
EXIT_BACKEND_UNREACHABLE = 3
EXIT_MODEL_MISSING = 4
EXIT_BRIDGE_FAILED = 5
EXIT_PDF_INVALID = 6
EXIT_PDF_ENCRYPTED = 7


def main() -> None:
    input_path, backend = parse_args()
    ensure_expected_venv()
    glmocr = load_glmocr_components()
    api_key = load_api_key()
    ensure_omlx_ready(backend, api_key)
    run_glmocr(input_path, backend, api_key, glmocr)


def parse_args() -> tuple[Path, Dict[str, Any]]:
    if len(sys.argv) != 3:
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: internal error: expected a document path and backend config.",
        )

    input_path = Path(sys.argv[1]).expanduser().resolve()

    try:
        backend = json.loads(sys.argv[2])
    except json.JSONDecodeError:
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: internal error: backend config could not be decoded.",
        )

    if not isinstance(backend, dict):
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: internal error: backend config must be an object.",
        )

    return input_path, backend


def ensure_expected_venv() -> None:
    package_root = Path(__file__).resolve().parent.parent
    expected_venv = package_root / ".venv"
    active_prefix = Path(sys.prefix).resolve()

    if active_prefix != expected_venv.resolve():
        fail(
            EXIT_BRIDGE_UNAVAILABLE,
            "transcribe-cli: Python bridge is not set up. Run `uv venv --python 3.12 --seed .venv`, then install `glmocr[selfhosted]`. See AGENTS.md.",
        )


def load_api_key() -> str:
    settings_path = Path.home() / ".omlx" / "settings.json"

    try:
        settings = json.loads(settings_path.read_text(encoding="utf-8"))
        api_key = settings["auth"]["api_key"]
    except Exception:
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: could not read the oMLX API key from ~/.omlx/settings.json.",
        )

    if not isinstance(api_key, str) or not api_key.strip():
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: the oMLX API key in ~/.omlx/settings.json is missing or empty.",
        )

    return api_key.strip()


def load_glmocr_components() -> Dict[str, Any]:
    try:
        with contextlib.redirect_stderr(io.StringIO()):
            glmocr_module = importlib.import_module("glmocr")
            image_utils = importlib.import_module("glmocr.utils.image_utils")
    except Exception as error:
        fail(
            EXIT_BRIDGE_UNAVAILABLE,
            'transcribe-cli: glmocr is not installed in `.venv`. Activate the venv and run `uv pip install "glmocr[selfhosted]"`.'
            f" ({clean_message(str(error))})",
        )

    return {
        "GlmOcr": glmocr_module.GlmOcr,
        "open_pdf": image_utils._open_pdf,
        "render_page": image_utils._render_page_to_pil,
    }


def ensure_omlx_ready(backend: Dict[str, Any], api_key: str) -> None:
    base_url = build_base_url(backend)
    model = get_backend_value(backend, "model")
    models_url = f"{base_url}/v1/models"

    try:
        response = request_json(
            method="GET",
            url=models_url,
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=10,
        )
    except Exception:
        fail(EXIT_BACKEND_UNREACHABLE, build_unreachable_message(base_url))

    model_ids: set[str] = set()
    if isinstance(response, dict):
        for item in response.get("data", []):
            if isinstance(item, dict) and isinstance(item.get("id"), str):
                model_ids.add(item["id"])

    attempt_model_load(base_url, model, api_key, model in model_ids)


def attempt_model_load(
    base_url: str, model: str, api_key: str, model_listed: bool
) -> None:
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )

    try:
        request_json(
            method="POST",
            url=f"{base_url}/admin/api/login",
            payload={"api_key": api_key, "remember": True},
            opener=opener,
            timeout=10,
        )
        request_json(
            method="POST",
            url=f"{base_url}/admin/api/models/{urllib.parse.quote(model, safe='')}/load",
            payload={},
            opener=opener,
            timeout=30,
        )
    except urllib.error.HTTPError as error:
        if error.code == 404:
            fail(EXIT_MODEL_MISSING, build_model_missing_message(model))
        if not model_listed:
            fail(EXIT_MODEL_MISSING, build_model_missing_message(model))
    except Exception:
        if not model_listed:
            fail(EXIT_MODEL_MISSING, build_model_missing_message(model))


def run_glmocr(
    input_path: Path,
    backend: Dict[str, Any],
    api_key: str,
    glmocr: Dict[str, Any],
) -> None:
    configure_environment(backend, api_key)
    input_kind = detect_input_kind(input_path)
    parser: Any = None
    result: Any = None

    try:
        with contextlib.redirect_stderr(io.StringIO()):
            parser = glmocr["GlmOcr"](mode="selfhosted")

        if input_kind == "pdf":
            markdown, metadata = transcribe_pdf_with_public_parse(
                parser,
                input_path,
                backend,
                glmocr,
            )
            emit_bridge_output(markdown, metadata)
            return

        try:
            with contextlib.redirect_stderr(io.StringIO()):
                result = parser.parse(str(input_path), save_layout_visualization=False)
        except Exception as error:
            fail_for_fatal_runtime_error(error, backend, input_kind)
            fail(
                EXIT_BRIDGE_FAILED,
                f"transcribe-cli: glmocr failed to parse the image: {clean_message(str(error))}",
            )

        markdown = extract_markdown_result(result, "image")
        emit_bridge_output(
            markdown,
            build_bridge_metadata(
                input_kind="image",
                source_path=input_path,
                total_pages=1,
                successful_pages=[1],
                failed_pages={},
                json_result=extract_json_result(result, "image"),
            ),
        )
    finally:
        if parser is not None:
            try:
                parser.close()
            except Exception:
                pass


def configure_environment(backend: Dict[str, Any], api_key: str) -> None:
    os.environ["GLMOCR_MODE"] = "selfhosted"
    os.environ["GLMOCR_OCR_API_URL"] = build_chat_url(backend)
    os.environ["GLMOCR_OCR_API_KEY"] = api_key
    os.environ["GLMOCR_OCR_MODEL"] = get_backend_value(backend, "model")
    os.environ["GLMOCR_LOG_LEVEL"] = "ERROR"
    os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"


def detect_input_kind(input_path: Path) -> str:
    if input_path.suffix.lower() == ".pdf":
        return "pdf"

    try:
        header = input_path.read_bytes()[:12]
    except Exception:
        return "image"

    return "pdf" if header.startswith(b"%PDF-") else "image"


def inspect_pdf(input_path: Path, open_pdf: Any) -> int:
    doc = None
    try:
        doc = open_pdf(str(input_path))
    except Exception as error:
        message = clean_message(str(error))
        if is_encrypted_pdf_message(message):
            fail(EXIT_PDF_ENCRYPTED, build_pdf_encrypted_message())
        fail(EXIT_PDF_INVALID, f"transcribe-cli: could not open the PDF: {message}")

    try:
        if bool(getattr(doc, "needs_pass", False)) or bool(
            getattr(doc, "is_encrypted", False)
        ):
            fail(EXIT_PDF_ENCRYPTED, build_pdf_encrypted_message())

        page_count = int(getattr(doc, "page_count", 0))
        if page_count <= 0:
            fail(
                EXIT_PDF_INVALID,
                "transcribe-cli: the PDF has zero pages and cannot be transcribed.",
            )

        return page_count
    finally:
        if doc is not None:
            doc.close()


def resolve_requested_pdf_pages(total_pages: int, backend: Dict[str, Any]) -> list[int]:
    raw_pages = backend.get("page_numbers")
    if raw_pages is None:
        return list(range(1, total_pages + 1))

    if not isinstance(raw_pages, list):
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: internal error: backend.page_numbers must be an array of page numbers.",
        )

    requested_pages: list[int] = []
    seen_pages: set[int] = set()
    for page_number in raw_pages:
        if type(page_number) is not int or page_number < 1 or page_number > total_pages:
            fail(
                EXIT_BRIDGE_FAILED,
                "transcribe-cli: internal error: backend.page_numbers must contain valid 1-based page numbers.",
            )
        if page_number in seen_pages:
            continue
        requested_pages.append(page_number)
        seen_pages.add(page_number)

    if not requested_pages:
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: internal error: backend.page_numbers must not be empty.",
        )

    requested_pages.sort()
    return requested_pages


def install_pdf_page_loader_hook(
    parser: Any, glmocr: Dict[str, Any], progress: "PdfProgressState"
) -> None:
    page_loader = parser._pipeline.page_loader

    def iter_pdf_with_progress(file_path: str):
        doc = None
        try:
            doc = glmocr["open_pdf"](file_path)
            for original_page in progress.active_pages:
                page_index = original_page - 1
                try:
                    page = doc.load_page(page_index)
                    image, _ = glmocr["render_page"](
                        page,
                        dpi=page_loader.pdf_dpi,
                        max_width_or_height=3500,
                    )
                except Exception as error:
                    emit_progress_lines(
                        progress.record_failure(
                            original_page, clean_message(str(error))
                        )
                    )
                    continue

                progress.record_render_success(original_page)
                yield image
        finally:
            if doc is not None:
                doc.close()

    page_loader._iter_pdf = iter_pdf_with_progress


def watch_pdf_progress(
    parser: Any, progress: "PdfProgressState", stop_event: threading.Event
) -> None:
    while not stop_event.wait(0.2):
        emit_progress_lines(collect_completed_pdf_pages(parser, progress))


def collect_completed_pdf_pages(parser: Any, progress: "PdfProgressState") -> list[str]:
    pipeline = getattr(parser, "_pipeline", None)
    state = getattr(pipeline, "_current_state", None)
    if state is None:
        return []

    successful_pages = progress.snapshot_successful_pages()
    if not successful_pages:
        return []

    layout_counts = {
        page_idx: len(page_results)
        for page_idx, page_results in state.layout_results_dict.items()
    }
    with state._results_lock:
        done_counts = {
            page_idx: len(page_results)
            for page_idx, page_results in state._results_by_page.items()
        }

    lines: list[str] = []
    for page_idx, original_page in enumerate(successful_pages):
        expected = layout_counts.get(page_idx)
        if expected is None:
            continue

        done = done_counts.get(page_idx, 0)
        if expected == 0 or done >= expected:
            lines.extend(progress.mark_success_complete(original_page))

    return lines


def build_pdf_markdown(result: Any, progress: "PdfProgressState") -> str:
    raw_markdown = extract_markdown_result(result, "pdf")
    json_result = result.json_result if hasattr(result, "json_result") else None
    if not isinstance(json_result, list):
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: glmocr returned an unexpected PDF response.",
        )

    successful_pages = progress.snapshot_successful_pages()
    failed_pages = progress.snapshot_failed_pages()
    success_blocks = split_raw_pdf_markdown(
        raw_markdown,
        build_expected_pdf_page_blocks(json_result),
    )
    page_index_map = {
        original_page: success_index
        for success_index, original_page in enumerate(successful_pages)
    }

    markdown_pages: list[str] = []
    for original_page in progress.active_pages:
        failure_reason = failed_pages.get(original_page)
        if failure_reason is not None:
            markdown_pages.append(
                f"<!-- transcribe-cli: page {original_page} failed: {failure_reason} -->"
            )
            continue

        success_index = page_index_map.get(original_page)
        if success_index is None or success_index >= len(success_blocks):
            markdown_pages.append(
                f"<!-- transcribe-cli: page {original_page} failed: missing output from glmocr -->"
            )
            continue

        markdown_pages.append(success_blocks[success_index])

    return "\n\n---\n\n".join(markdown_pages).replace("\r\n", "\n").rstrip()


def build_expected_pdf_page_blocks(json_result: list[Any]) -> list[str]:
    image_counter = 0
    page_blocks: list[str] = []
    for page_index, page_results in enumerate(json_result):
        if not isinstance(page_results, list):
            fail(
                EXIT_BRIDGE_FAILED,
                "transcribe-cli: glmocr returned malformed PDF page output.",
            )

        parts: list[str] = []
        for item in page_results:
            if not isinstance(item, dict):
                continue

            if item.get("label") == "image":
                image_path = item.get("image_path")
                if isinstance(image_path, str) and image_path.strip():
                    parts.append(f"![Image {page_index}-{image_counter}]({image_path})")
                    image_counter += 1
                continue

            content = item.get("content")
            if isinstance(content, str) and content:
                parts.append(content)

        page_blocks.append("\n\n".join(parts))

    return page_blocks


def split_raw_pdf_markdown(raw_markdown: str, expected_pages: list[str]) -> list[str]:
    raw_pages: list[str] = []
    offset = 0

    for page_index, expected_page in enumerate(expected_pages):
        next_offset = offset + len(expected_page)
        if raw_markdown[offset:next_offset] != expected_page:
            fail(
                EXIT_BRIDGE_FAILED,
                "transcribe-cli: glmocr returned PDF markdown that could not be normalized safely.",
            )

        raw_pages.append(raw_markdown[offset:next_offset])
        offset = next_offset

        if page_index == len(expected_pages) - 1:
            continue

        if raw_markdown[offset : offset + 2] != "\n\n":
            fail(
                EXIT_BRIDGE_FAILED,
                "transcribe-cli: glmocr returned PDF markdown that could not be normalized safely.",
            )
        offset += 2

    if offset != len(raw_markdown):
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: glmocr returned PDF markdown that could not be normalized safely.",
        )

    return raw_pages


def transcribe_pdf_with_public_parse(
    parser: Any,
    input_path: Path,
    backend: Dict[str, Any],
    glmocr: Dict[str, Any],
) -> tuple[str, Dict[str, Any]]:
    total_pages = inspect_pdf(input_path, glmocr["open_pdf"])
    requested_pages = resolve_requested_pdf_pages(total_pages, backend)
    progress = PdfProgressState(total_pages, requested_pages)
    install_pdf_page_loader_hook(parser, glmocr, progress)
    watcher_stop = threading.Event()
    watcher = threading.Thread(
        target=watch_pdf_progress,
        args=(parser, progress, watcher_stop),
        daemon=True,
    )
    watcher.start()

    try:
        with contextlib.redirect_stderr(io.StringIO()):
            result = parser.parse(str(input_path), save_layout_visualization=False)
    except Exception as error:
        watcher_stop.set()
        watcher.join(timeout=1)
        fail_for_fatal_runtime_error(error, backend, "pdf")
        return transcribe_pdf_document(
            input_path,
            backend,
            glmocr,
            requested_pages=requested_pages,
            emit_from_page=progress.next_page_to_emit,
        )

    watcher_stop.set()
    watcher.join(timeout=1)
    emit_progress_lines(progress.complete_all_successes())
    return (
        build_pdf_markdown(result, progress),
        build_bridge_metadata(
            input_kind="pdf",
            source_path=input_path,
            total_pages=progress.total_pages,
            successful_pages=progress.snapshot_successful_pages(),
            failed_pages=progress.snapshot_failed_pages(),
            json_result=extract_json_result(result, "pdf"),
        ),
    )


def transcribe_pdf_document(
    input_path: Path,
    backend: Dict[str, Any],
    glmocr: Dict[str, Any],
    requested_pages: Optional[list[int]] = None,
    emit_from_page: int = 1,
) -> tuple[str, Dict[str, Any]]:
    total_pages = inspect_pdf(input_path, glmocr["open_pdf"])
    pages_to_process = requested_pages or resolve_requested_pdf_pages(
        total_pages, backend
    )
    parser: Any = None
    doc = None
    markdown_pages: list[str] = []
    successful_pages: list[int] = []
    failed_pages: dict[int, str] = {}
    json_pages: list[Any] = []

    try:
        with contextlib.redirect_stderr(io.StringIO()):
            parser = glmocr["GlmOcr"](mode="selfhosted")
        page_loader = parser._pipeline.page_loader
        doc = glmocr["open_pdf"](str(input_path))
        for page_number in pages_to_process:
            page_index = page_number - 1
            try:
                page = doc.load_page(page_index)
                image, _ = glmocr["render_page"](
                    page,
                    dpi=page_loader.pdf_dpi,
                    max_width_or_height=3500,
                )
            except Exception as error:
                reason = clean_message(str(error))
                failed_pages[page_number] = reason
                if page_number >= emit_from_page:
                    emit_progress_lines(
                        [
                            f"transcribe-cli: page {page_number}/{total_pages} failed: {reason}"
                        ]
                    )
                markdown_pages.append(
                    f"<!-- transcribe-cli: page {page_number} failed: {reason} -->"
                )
                continue

            page_markdown, page_json, failure_reason = parse_pdf_page_result(
                parser,
                image,
                page_number,
                total_pages,
                backend,
                emit_progress=page_number >= emit_from_page,
            )
            markdown_pages.append(page_markdown)
            if failure_reason is not None:
                failed_pages[page_number] = failure_reason
                continue
            successful_pages.append(page_number)
            json_pages.append(page_json)
    finally:
        if doc is not None:
            doc.close()
        if parser is not None:
            try:
                parser.close()
            except Exception:
                pass

    return (
        "\n\n---\n\n".join(markdown_pages).replace("\r\n", "\n").rstrip(),
        build_bridge_metadata(
            input_kind="pdf",
            source_path=input_path,
            total_pages=total_pages,
            successful_pages=successful_pages,
            failed_pages=failed_pages,
            json_result=json_pages,
        ),
    )


def parse_pdf_page_result(
    parser: Any,
    image: Any,
    page_number: int,
    total_pages: int,
    backend: Dict[str, Any],
    emit_progress: bool,
) -> tuple[str, list[Any], Optional[str]]:
    try:
        with contextlib.redirect_stderr(io.StringIO()):
            result = parser.parse(
                image_to_png_bytes(image), save_layout_visualization=False
            )
    except Exception as error:
        fail_for_fatal_runtime_error(error, backend, "pdf")
        reason = clean_message(str(error))
        if emit_progress:
            emit_progress_lines(
                [f"transcribe-cli: page {page_number}/{total_pages} failed: {reason}"]
            )
        return (
            f"<!-- transcribe-cli: page {page_number} failed: {reason} -->",
            [],
            reason,
        )

    if emit_progress:
        emit_progress_lines([f"transcribe-cli: page {page_number}/{total_pages}"])
    json_result = extract_json_result(result, "pdf")
    return (
        extract_markdown_result(result, "pdf"),
        json_result[0] if json_result else [],
        None,
    )


def image_to_png_bytes(image: Any) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def extract_markdown_result(result: Any, input_kind: str) -> str:
    markdown = result.markdown_result if hasattr(result, "markdown_result") else ""
    if not isinstance(markdown, str):
        fail(
            EXIT_BRIDGE_FAILED,
            f"transcribe-cli: glmocr returned an unexpected {input_kind} response.",
        )
    return markdown.replace("\r\n", "\n").rstrip()


def extract_json_result(result: Any, input_kind: str) -> list[Any]:
    json_result = result.json_result if hasattr(result, "json_result") else None
    if not isinstance(json_result, list):
        fail(
            EXIT_BRIDGE_FAILED,
            f"transcribe-cli: glmocr returned an unexpected {input_kind} JSON response.",
        )
    return json_result


def emit_bridge_output(markdown: str, metadata: Dict[str, Any]) -> None:
    metadata_path = write_bridge_metadata(metadata)
    print(
        f"transcribe-cli: json-result-path {metadata_path}",
        file=sys.__stderr__,
        flush=True,
    )
    sys.stdout.write(markdown)


def write_bridge_metadata(metadata: Dict[str, Any]) -> str:
    fd, path = tempfile.mkstemp(prefix="transcribe-cli-", suffix=".json")
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(metadata, handle, ensure_ascii=False)
    return path


def build_bridge_metadata(
    input_kind: str,
    source_path: Path,
    total_pages: int,
    successful_pages: list[int],
    failed_pages: dict[int, str],
    json_result: list[Any],
) -> Dict[str, Any]:
    return {
        "input_kind": input_kind,
        "source_path": str(source_path),
        "total_pages": total_pages,
        "successful_pages": successful_pages,
        "failed_pages": {str(page): reason for page, reason in failed_pages.items()},
        "json_result": json_result,
    }


def emit_progress_lines(lines: list[str]) -> None:
    for line in lines:
        print(line, file=sys.__stderr__, flush=True)


def fail_for_fatal_runtime_error(
    error: Exception, backend: Dict[str, Any], input_kind: str
) -> None:
    message = clean_message(str(error))
    lowered = message.lower()
    base_url = build_base_url(backend)
    model = get_backend_value(backend, "model")

    if any(
        token in lowered
        for token in [
            "connection refused",
            "failed to establish a new connection",
            "timed out",
            "failed to connect",
        ]
    ):
        fail(EXIT_BACKEND_UNREACHABLE, build_unreachable_message(base_url))

    if any(
        token in lowered
        for token in ["model not found", "does not exist", "unknown model"]
    ):
        fail(EXIT_MODEL_MISSING, build_model_missing_message(model))

    if input_kind == "pdf":
        if is_encrypted_pdf_message(lowered):
            fail(EXIT_PDF_ENCRYPTED, build_pdf_encrypted_message())

        if any(
            token in lowered
            for token in [
                "page not in document",
                "cannot open broken document",
                "file data error",
                "cannot recognize file type",
                "format error",
                "bad xref",
            ]
        ):
            fail(
                EXIT_PDF_INVALID, f"transcribe-cli: could not parse the PDF: {message}"
            )


def request_json(
    method: str,
    url: str,
    headers: Optional[Dict[str, str]] = None,
    payload: Optional[object] = None,
    opener: Optional[urllib.request.OpenerDirector] = None,
    timeout: int = 10,
) -> Any:
    request_headers = {"Accept": "application/json"}
    if headers:
        request_headers.update(headers)

    data = None
    if payload is not None:
        request_headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")

    request = urllib.request.Request(
        url, data=data, headers=request_headers, method=method
    )
    opener_or_default = opener.open if opener is not None else urllib.request.urlopen

    with opener_or_default(request, timeout=timeout) as response:
        body = response.read().decode("utf-8")
        return json.loads(body) if body else {}


def build_base_url(backend: Dict[str, Any]) -> str:
    return (
        f"http://{get_backend_value(backend, 'api_host')}:{get_backend_port(backend)}"
    )


def build_chat_url(backend: Dict[str, Any]) -> str:
    return f"{build_base_url(backend)}{get_backend_value(backend, 'api_path')}"


def get_backend_value(backend: Dict[str, Any], key: str) -> str:
    value = backend.get(key)
    if not isinstance(value, str) or not value.strip():
        fail(
            EXIT_BRIDGE_FAILED,
            f"transcribe-cli: internal error: backend.{key} must be a non-empty string.",
        )
    return value.strip()


def get_backend_port(backend: Dict[str, Any]) -> int:
    value = backend.get("api_port")
    if type(value) is not int or value <= 0:
        fail(
            EXIT_BRIDGE_FAILED,
            "transcribe-cli: internal error: backend.api_port must be a positive integer.",
        )
    return value


def build_unreachable_message(base_url: str) -> str:
    return (
        f"transcribe-cli: oMLX is unreachable at {base_url}. Check `lsof -i :8000`, or bounce the LaunchAgent with "
        "`launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/ai.omlx.server.plist` and "
        "`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.omlx.server.plist`."
    )


def build_model_missing_message(model: str) -> str:
    return (
        f"transcribe-cli: model `{model}` is not available on oMLX. Download it into `~/.omlx/models/{model}/` "
        "and restart or reload oMLX."
    )


def build_pdf_encrypted_message() -> str:
    return "transcribe-cli: the PDF is encrypted. Decrypt it first with `qpdf --decrypt input.pdf output.pdf`."


def is_encrypted_pdf_message(message: str) -> bool:
    return any(token in message for token in ["encrypted", "password", "authenticate"])


def clean_message(message: str) -> str:
    return " ".join(message.split()) or "unknown error"


def fail(code: int, message: str) -> NoReturn:
    print(message, file=sys.stderr)
    raise SystemExit(code)


class PdfProgressState:
    def __init__(self, total_pages: int, active_pages: Optional[list[int]] = None):
        self.total_pages = total_pages
        self.active_pages = list(active_pages or range(1, total_pages + 1))
        self.successful_pages: list[int] = []
        self.failed_pages: dict[int, str] = {}
        self.completed_success_pages: set[int] = set()
        self._next_emit_index = 0
        self.next_page_to_emit = (
            self.active_pages[0] if self.active_pages else total_pages + 1
        )
        self._lock = threading.Lock()

    def record_render_success(self, original_page: int) -> None:
        with self._lock:
            self.successful_pages.append(original_page)

    def record_failure(self, original_page: int, reason: str) -> list[str]:
        with self._lock:
            self.failed_pages.setdefault(original_page, reason)
            return self._drain_ready_lines_locked()

    def mark_success_complete(self, original_page: int) -> list[str]:
        with self._lock:
            self.completed_success_pages.add(original_page)
            return self._drain_ready_lines_locked()

    def complete_all_successes(self) -> list[str]:
        with self._lock:
            self.completed_success_pages.update(self.successful_pages)
            return self._drain_ready_lines_locked()

    def snapshot_successful_pages(self) -> list[int]:
        with self._lock:
            return list(self.successful_pages)

    def snapshot_failed_pages(self) -> dict[int, str]:
        with self._lock:
            return dict(self.failed_pages)

    def _drain_ready_lines_locked(self) -> list[str]:
        lines: list[str] = []
        while self._next_emit_index < len(self.active_pages):
            page_number = self.active_pages[self._next_emit_index]
            if page_number in self.failed_pages:
                lines.append(
                    f"transcribe-cli: page {page_number}/{self.total_pages} failed: {self.failed_pages[page_number]}"
                )
                self._next_emit_index += 1
                continue

            if page_number in self.completed_success_pages:
                lines.append(f"transcribe-cli: page {page_number}/{self.total_pages}")
                self._next_emit_index += 1
                continue

            break

        if self._next_emit_index < len(self.active_pages):
            self.next_page_to_emit = self.active_pages[self._next_emit_index]
        else:
            self.next_page_to_emit = self.total_pages + 1

        return lines


if __name__ == "__main__":
    main()
