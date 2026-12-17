#!/usr/bin/env bash
set -euo pipefail

# exercises the ci-log.sh helpers under set -euo pipefail, inside GitHub Actions
# and outside it. needs only bash, cat, tr, cmp, diff, grep and seq.
scripts_dir="$(cd -- "$(dirname "$0")" && pwd)"
work_dir="$(mktemp -d)"
trap 'rm -rf -- "$work_dir"' EXIT
bash_bin="$(command -v bash)"

# the environment of the calling shell cannot select GitHub Actions.
unset GITHUB_ACTIONS

# runs a snippet that has sourced ci-log.sh under strict options, with the
# GitHub Actions file commands pointing at fresh files.
run_snippet() {
  : > "$work_dir/output"
  : > "$work_dir/environment"
  : > "$work_dir/summary"
  status=0
  "$bash_bin" -c 'set -euo pipefail; source "$1"; shift; eval "$1"' _ "$scripts_dir/ci-log.sh" "$1" > "$work_dir/stdout" 2> "$work_dir/stderr" || status=$?
}

expect_stdout() {
  printf '%s' "$1" > "$work_dir/expected"
  if ! cmp -s "$work_dir/expected" "$work_dir/stdout"; then
    echo "Unexpected stdout for: $2" >&2
    diff "$work_dir/expected" "$work_dir/stdout" >&2 || true
    exit 1
  fi
}

expect_status() {
  if [[ "$status" != "$1" ]]; then
    echo "Expected status $1, got $status for: $2" >&2
    exit 1
  fi
}

expect_file() {
  printf '%s' "$1" > "$work_dir/expected"
  if ! cmp -s "$work_dir/expected" "$2"; then
    echo "Unexpected content in $2 for: $3" >&2
    diff "$work_dir/expected" "$2" >&2 || true
    exit 1
  fi
}

github_env=(GITHUB_ACTIONS=true GITHUB_OUTPUT="$work_dir/output" GITHUB_ENV="$work_dir/environment" GITHUB_STEP_SUMMARY="$work_dir/summary")
outside_env=(GITHUB_OUTPUT="$work_dir/output" GITHUB_ENV="$work_dir/environment" GITHUB_STEP_SUMMARY="$work_dir/summary")

# --- inside GitHub Actions ---

export "${github_env[@]}"

run_snippet 'ci_error "an error"; ci_warning "a warning"; ci_notice "a notice"; echo reached'
expect_status 0 'annotations'
expect_stdout $'::error::an error\n::warning::a warning\n::notice::a notice\nreached\n' 'annotations'

# percent, CR and LF are escaped the way @actions/core does.
run_snippet 'ci_error "100% done"; ci_warning $'"'"'one\ntwo\r'"'"'; ci_notice "a%0Ab"'
expect_status 0 'escaping'
expect_stdout $'::error::100%25 done\n::warning::one%0Atwo%0D\n::notice::a%250Ab\n' 'escaping'

run_snippet 'ci_error "joined" "words"'
expect_stdout $'::error::joined words\n' 'joined words'

run_snippet 'ci_group "a group"; echo inside; ci_endgroup'
expect_stdout $'::group::a group\ninside\n::endgroup::\n' 'group'

run_snippet 'ci_set_output key "value with = and spaces"; ci_set_output empty ""; echo "status $?"'
expect_status 0 'ci_set_output'
expect_file $'key=value with = and spaces\nempty=\n' "$work_dir/output" 'ci_set_output'
expect_file '' "$work_dir/environment" 'ci_set_output leaves the environment file alone'
expect_stdout $'status 0\n' 'ci_set_output'

run_snippet 'ci_export NAME "a value"; ci_export OTHER x'
expect_status 0 'ci_export'
expect_file $'NAME=a value\nOTHER=x\n' "$work_dir/environment" 'ci_export'
expect_file '' "$work_dir/output" 'ci_export leaves the output file alone'

run_snippet 'printf "# one\nline two\n" | ci_summary; printf "no newline" | ci_summary; echo "status $?"'
expect_status 0 'ci_summary'
expect_file $'# one\nline two\nno newline' "$work_dir/summary" 'ci_summary'

# a value with a newline is rejected, and nothing is written.
run_snippet 'ci_set_output key $'"'"'first\nsecond'"'"'; echo unreachable'
expect_status 1 'newline in an output value'
expect_file '' "$work_dir/output" 'newline in an output value'
grep -qF "::error::ci_set_output: the value for 'key' contains a newline" "$work_dir/stdout"
if grep -q 'unreachable\|first' "$work_dir/stdout"; then
  echo "A rejected value reached the log" >&2
  exit 1
fi
run_snippet 'ci_export NAME $'"'"'first\nsecond'"'"''
expect_status 1 'newline in an environment value'
expect_file '' "$work_dir/environment" 'newline in an environment value'
run_snippet 'ci_set_output $'"'"'bad\nname'"'"' value'
expect_status 1 'newline in a name'
run_snippet 'ci_set_output a=b value'
expect_status 1 'equals sign in a name'
run_snippet 'ci_set_output "" value'
expect_status 1 'empty name'
expect_file '' "$work_dir/output" 'invalid names'

# an unwritable target passes the shell's own redirection error through, returns
# non-zero, and lets the caller's EXIT trap run.
unwritable="$work_dir/missing directory/file"
for helper in 'ci_set_output key value' 'ci_export NAME value'; do
  GITHUB_OUTPUT="$unwritable" GITHUB_ENV="$unwritable" run_snippet "trap 'echo trap ran' EXIT; $helper; echo unreachable"
  expect_status 1 "$helper to an unwritable target"
  grep -qF 'No such file or directory' "$work_dir/stderr"
  expect_stdout $'trap ran\n' "$helper to an unwritable target"
done
GITHUB_STEP_SUMMARY="$unwritable" run_snippet "trap 'echo trap ran' EXIT; echo text | ci_summary; echo unreachable"
expect_status 1 'ci_summary to an unwritable target'
grep -qF 'No such file or directory' "$work_dir/stderr"
expect_stdout $'trap ran\n' 'ci_summary to an unwritable target'

# a missing file command variable is reported, not an unbound-variable abort.
run_snippet 'unset GITHUB_OUTPUT; ci_set_output key value'
expect_status 1 'unset GITHUB_OUTPUT'
grep -qF "::error::ci_set_output: cannot record 'key' because GITHUB_OUTPUT is not set." "$work_dir/stdout"
run_snippet 'unset GITHUB_ENV; ci_export NAME value'
expect_status 1 'unset GITHUB_ENV'
run_snippet 'unset GITHUB_STEP_SUMMARY; echo text | ci_summary'
expect_status 1 'unset GITHUB_STEP_SUMMARY'
grep -qF '::error::ci_summary: cannot record the summary because GITHUB_STEP_SUMMARY is not set.' "$work_dir/stdout"

# --- outside GitHub Actions ---

unset GITHUB_ACTIONS
export "${outside_env[@]}"

run_snippet 'ci_error "an error"; ci_warning "a warning"; ci_notice "a notice"; ci_error "100% $(printf "x\ny")"'
expect_status 0 'plain annotations'
expect_stdout $'error: an error\nwarning: a warning\nnotice: a notice\nerror: 100% x\ny\n' 'plain annotations'

run_snippet 'ci_group "a group"; echo inside; ci_endgroup'
expect_stdout $'--- a group\ninside\n' 'plain group'

# an output that cannot be recorded fails loudly, naming the key, and writes nothing.
run_snippet 'ci_set_output head-sha secret-looking-value; echo unreachable'
expect_status 1 'ci_set_output outside GitHub Actions'
expect_stdout $'error: ci_set_output: cannot record \'head-sha\' outside GitHub Actions.\n' 'ci_set_output outside GitHub Actions'
expect_file '' "$work_dir/output" 'ci_set_output outside GitHub Actions'
run_snippet 'ci_export TOOL_PATH /somewhere'
expect_status 1 'ci_export outside GitHub Actions'
expect_stdout $'error: ci_export: cannot record \'TOOL_PATH\' outside GitHub Actions.\n' 'ci_export outside GitHub Actions'
expect_file '' "$work_dir/environment" 'ci_export outside GitHub Actions'

# a summary is read and discarded, so a writer upstream of it never sees a closed pipe.
run_snippet 'seq 1 100000 | ci_summary; echo "status $?"'
expect_status 0 'ci_summary outside GitHub Actions'
expect_stdout $'status 0\n' 'ci_summary outside GitHub Actions'
expect_file '' "$work_dir/summary" 'ci_summary outside GitHub Actions'

echo 'ci-log.sh annotation, escaping, output, export and summary checks passed inside and outside GitHub Actions.'
