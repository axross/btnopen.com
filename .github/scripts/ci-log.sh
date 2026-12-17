#!/usr/bin/env bash
# sourced by the scripts of the workflows under .github/. annotations and log
# groups are GitHub Actions workflow commands, printed as plain lines outside
# GitHub Actions. the output helpers record through GitHub Actions file commands
# when GITHUB_ACTIONS is true, and fail loudly anywhere else.
# compatible with bash 3.2, and every helper returns 0 on success, so it is safe
# under set -e, set -u and pipefail.

# escapes a workflow-command message the way @actions/core does: percent, CR, LF.
_ci_escape_data() {
  local data=$1 percent='%' cr=$'\r' lf=$'\n'
  data=${data//"$percent"/%25}
  data=${data//"$cr"/%0D}
  data=${data//"$lf"/%0A}
  printf '%s' "$data"
}

# prints one annotation: a workflow command under GitHub Actions, a plain line elsewhere.
_ci_annotate() {
  local level=$1
  shift
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    printf '::%s::%s\n' "$level" "$(_ci_escape_data "$*")"
  else
    printf '%s: %s\n' "$level" "$*"
  fi
}

ci_error() {
  _ci_annotate error "$@"
}

ci_warning() {
  _ci_annotate warning "$@"
}

ci_notice() {
  _ci_annotate notice "$@"
}

ci_group() {
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    echo "::group::$*"
  else
    echo "--- $*"
  fi
}

ci_endgroup() {
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    echo "::endgroup::"
  fi
}

# records name=value for the later steps, appended to the file that the named
# variable holds under GitHub Actions. a failed write passes the shell's own
# redirection error through and returns non-zero.
_ci_record_pair() {
  local helper=$1 file_variable=$2 name=$3 value=$4 target
  if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
    ci_error "$helper: cannot record '$name' outside GitHub Actions."
    return 1
  fi
  if [[ -z "$name" || "$name" == *=* || "$name" == *$'\n'* ]]; then
    ci_error "$helper: the name must be non-empty and hold no '=' or newline."
    return 1
  fi
  if [[ "$value" == *$'\n'* ]]; then
    ci_error "$helper: the value for '$name' contains a newline, which this helper does not encode."
    return 1
  fi
  target=${!file_variable-}
  if [[ -z "$target" ]]; then
    ci_error "$helper: cannot record '$name' because $file_variable is not set."
    return 1
  fi
  printf '%s=%s\n' "$name" "$value" >> "$target" || return 1
}

# ci_set_output <key> <value>: sets a step output.
ci_set_output() {
  _ci_record_pair ci_set_output GITHUB_OUTPUT "${1-}" "${2-}"
}

# ci_export <name> <value>: sets an environment variable for the later steps of the job.
ci_export() {
  _ci_record_pair ci_export GITHUB_ENV "${1-}" "${2-}"
}

# ci_summary: appends standard input to the step summary under GitHub Actions,
# and reads and discards it anywhere else.
ci_summary() {
  if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
    cat > /dev/null
    return 0
  fi
  if [[ -z "${GITHUB_STEP_SUMMARY:-}" ]]; then
    cat > /dev/null
    ci_error "ci_summary: cannot record the summary because GITHUB_STEP_SUMMARY is not set."
    return 1
  fi
  cat >> "$GITHUB_STEP_SUMMARY" || return 1
}
