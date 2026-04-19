#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PACKAGE_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${PACKAGE_ROOT}/../.." && pwd)"

CLI_TARGET="${PACKAGE_ROOT}/dist/cli.js"
SKILL_TARGET="${PACKAGE_ROOT}/skill/SKILL.md"

BIN_DIR="${HOME}/.local/bin"
BIN_LINK="${BIN_DIR}/transcribe-cli"

SKILL_DIR="${HOME}/.config/oco/skills/transcribe-cli"
SKILL_LINK="${SKILL_DIR}/SKILL.md"

ensure_build() {
    if [[ -f "${CLI_TARGET}" ]]; then
        return
    fi

    printf 'transcribe-cli install: dist/cli.js is missing, running npm run build at repo root...\n'
    (cd "${REPO_ROOT}" && npm run build)

    if [[ ! -f "${CLI_TARGET}" ]]; then
        printf 'transcribe-cli install: build completed but %s is still missing.\n' "${CLI_TARGET}" >&2
        exit 1
    fi
}

ensure_symlink() {
    local link_path="$1"
    local target_path="$2"
    local label="$3"

    if [[ -L "${link_path}" ]]; then
        local current_target
        current_target="$(readlink "${link_path}")"
        if [[ "${current_target}" == "${target_path}" ]]; then
            printf 'OK: %s already points at %s\n' "${label}" "${target_path}"
            return
        fi

        ln -sfn "${target_path}" "${link_path}"
        printf 'Linked: %s -> %s\n' "${link_path}" "${target_path}"
        return
    fi

    if [[ -e "${link_path}" ]]; then
        printf 'transcribe-cli install: %s exists and is not a symlink: %s\n' "${label}" "${link_path}" >&2
        exit 1
    fi

    ln -s "${target_path}" "${link_path}"
    printf 'Linked: %s -> %s\n' "${link_path}" "${target_path}"
}

if [[ ! -f "${SKILL_TARGET}" ]]; then
    printf 'transcribe-cli install: missing skill file at %s\n' "${SKILL_TARGET}" >&2
    exit 1
fi

ensure_build
chmod +x "${CLI_TARGET}"

mkdir -p "${BIN_DIR}"
mkdir -p "${SKILL_DIR}"

ensure_symlink "${BIN_LINK}" "${CLI_TARGET}" "CLI symlink"
ensure_symlink "${SKILL_LINK}" "${SKILL_TARGET}" "skill symlink"

printf '\nInstall summary\n'
printf '  CLI:   %s -> %s\n' "${BIN_LINK}" "${CLI_TARGET}"
printf '  Skill: %s -> %s\n' "${SKILL_LINK}" "${SKILL_TARGET}"
printf '\nNext steps\n'
printf '  1. transcribe-cli --version\n'
printf '  2. transcribe-cli /tmp/omlx-test.png\n'
printf '  3. transcribe-cli /tmp/transcribe-tests/attention.pdf\n'
