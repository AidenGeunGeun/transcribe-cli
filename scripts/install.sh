#!/usr/bin/env bash

# transcribe-cli installer.
#
#   scripts/install.sh                 build + link the CLI and the skill into every
#                                      detected agent harness (OpenCode, Codex, Cursor)
#   scripts/install.sh --with-hybrid   also provision the Python hybrid backend
#                                      (heavy: docling + EasyOCR; first model download is large)
#
# The skill is linked, never copied: a single source of truth lives at
# packages/transcribe-cli/skill/SKILL.md and every harness points at it.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PACKAGE_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

CLI_TARGET="${PACKAGE_ROOT}/dist/cli.js"
SKILL_TARGET="${PACKAGE_ROOT}/skill/SKILL.md"

BIN_DIR="${HOME}/.local/bin"
BIN_LINK="${BIN_DIR}/transcribe-cli"

WITH_HYBRID=0
for arg in "$@"; do
    case "${arg}" in
        --with-hybrid) WITH_HYBRID=1 ;;
        *) printf 'transcribe-cli install: unknown argument: %s\n' "${arg}" >&2; exit 1 ;;
    esac
done

ensure_build() {
    # Always build so the linked dist/cli.js reflects current source, not a stale compile.
    printf 'transcribe-cli install: building...\n'
    (cd "${PACKAGE_ROOT}" && npm run build)
    if [[ ! -f "${CLI_TARGET}" ]]; then
        printf 'transcribe-cli install: build completed but %s is still missing.\n' "${CLI_TARGET}" >&2
        exit 1
    fi
}

# Link (or refresh) a symlink, refusing to clobber a real file by accident.
ensure_symlink() {
    local link_path="$1"
    local target_path="$2"
    local label="$3"

    if [[ -L "${link_path}" ]]; then
        ln -sfn "${target_path}" "${link_path}"
        printf 'OK: %s -> %s\n' "${label}" "${target_path}"
        return
    fi
    if [[ -e "${link_path}" ]]; then
        printf 'transcribe-cli install: %s exists and is not a symlink, leaving it alone: %s\n' "${label}" "${link_path}" >&2
        return
    fi
    ln -s "${target_path}" "${link_path}"
    printf 'Linked: %s -> %s\n' "${label}" "${target_path}"
}

# Link the skill into a harness only when that harness's skills root already exists.
link_skill_into() {
    local skills_root="$1"
    local label="$2"
    if [[ ! -d "${skills_root}" ]]; then
        printf 'Skipped: %s not present (%s)\n' "${label}" "${skills_root}"
        return
    fi
    local skill_dir="${skills_root}/transcribe-cli"
    mkdir -p "${skill_dir}"
    ensure_symlink "${skill_dir}/SKILL.md" "${SKILL_TARGET}" "${label} skill"
}

provision_hybrid() {
    printf '\nProvisioning hybrid backend (this downloads docling + EasyOCR)...\n'
    if ! command -v uv >/dev/null 2>&1; then
        printf 'transcribe-cli install: uv is required for --with-hybrid. Install uv first.\n' >&2
        exit 1
    fi
    if [[ ! -d "${PACKAGE_ROOT}/.venv" ]]; then
        uv venv --python 3.12 --seed "${PACKAGE_ROOT}/.venv"
    fi
    # shellcheck disable=SC1091
    source "${PACKAGE_ROOT}/.venv/bin/activate"
    uv pip install "opendataloader-pdf[hybrid]"
    deactivate
    printf 'Hybrid backend installed into %s/.venv\n' "${PACKAGE_ROOT}"
}

if [[ ! -f "${SKILL_TARGET}" ]]; then
    printf 'transcribe-cli install: missing skill file at %s\n' "${SKILL_TARGET}" >&2
    exit 1
fi

ensure_build
chmod +x "${CLI_TARGET}"

mkdir -p "${BIN_DIR}"
ensure_symlink "${BIN_LINK}" "${CLI_TARGET}" "CLI"

link_skill_into "${HOME}/.config/opencode/skill" "OpenCode"
link_skill_into "${HOME}/.codex/skills" "Codex"
link_skill_into "${HOME}/.cursor/skills-cursor" "Cursor"

if [[ "${WITH_HYBRID}" -eq 1 ]]; then
    provision_hybrid
fi

printf '\nInstall summary\n'
printf '  CLI:   %s -> %s\n' "${BIN_LINK}" "${CLI_TARGET}"
printf '  Skill source of truth: %s\n' "${SKILL_TARGET}"
if [[ "${WITH_HYBRID}" -eq 0 ]]; then
    printf '\nHybrid backend not installed. Native mode (digital-text PDFs) works now.\n'
    printf 'For scanned pages, complex tables, and LaTeX formulas, run: scripts/install.sh --with-hybrid\n'
fi
printf '\nQuick check\n'
printf '  transcribe-cli --version\n'
printf '  transcribe-cli /path/to/paper.pdf --no-hybrid\n'
