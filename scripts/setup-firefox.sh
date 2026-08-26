#!/usr/bin/env bash
# Issue an admin client certificate from the deployed stack and import it into a
# Firefox profile of your choosing.

set -Eeuo pipefail

usage() {
  cat <<'USAGE'
Usage: setup-firefox.sh [OPTIONS] <callsign>

Creates the admin if needed, then imports their client certificate into one
Firefox profile. Without --profile the profiles found are listed for selection.


Options:
  -p, --profile ID  Profile to use: its name, its directory, or the id the
                    directory starts with
      --list        List the profiles found and exit
  -y, --yes         Use Firefox's default profile, skip the prompt
      --clear[=NAME]
                    Remove OpenDefence certificates from the profile first,
                    after showing what matches and asking. NAME keeps it to one
                    deployment (localmaeher, amazing-deployment, ...); without it
                    every OpenDefence certificate matches.
      --no-open     Don't launch Firefox afterwards
  -h, --help        Show this help

Environment:
  NAMESPACE         Kubernetes namespace (default: opendefence-system)
  KUBE_CONTEXT      kubectl context to use (default: the current one)
  HOST              Deployment host (default: read from the public-tls certificate)
USAGE
}

if [[ -t 1 ]]; then
  BOLD=$'\e[1m' DIM=$'\e[2m' RED=$'\e[31m' YELLOW=$'\e[33m' RESET=$'\e[0m'
else
  BOLD='' DIM='' RED='' YELLOW='' RESET=''
fi

title() { printf '\n%s%s%s\n' "$BOLD" "$*" "$RESET"; }
detail() { printf '  %s\n' "$*"; }
warn() { printf '%swarning:%s %s\n' "$YELLOW" "$RESET" "$*" >&2; }
die() {
  printf '%serror:%s %s\n' "$RED" "$RESET" "$*" >&2
  exit 1
}
confirm() {
  [[ $AUTO_YES -eq 1 ]] && return 0
  [[ -t 0 ]] || die "Refusing to $1 without --yes"
  local answer
  read -r -p "  $1? [y/N] " answer
  [[ "${answer,,}" == y || "${answer,,}" == yes ]] || die "Cancelled"
}

NAMESPACE="${NAMESPACE:-opendefence-system}"
KUBE_CONTEXT="${KUBE_CONTEXT:-}"
HOST="${HOST:-}"

WANT_PROFILE=""
LIST_ONLY=0
CLEAR=0
CLEAR_MATCH=""
PICKED=0
OPEN_BROWSER=1
AUTO_YES=0
declare -a ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
  -p | --profile)
    WANT_PROFILE="${2:?--profile needs a value}"
    shift
    ;;
  --list) LIST_ONLY=1 ;;
  --clear) CLEAR=1 ;;
  --clear=*)
    CLEAR=1
    CLEAR_MATCH="${1#*=}"
    ;;
  --no-open) OPEN_BROWSER=0 ;;
  -y | --yes) AUTO_YES=1 ;;
  -h | --help)
    usage
    exit 0
    ;;
  -*) die "Unknown option: $1" ;;
  *) ARGS+=("$1") ;;
  esac
  shift
done

[[ ${#ARGS[@]} -le 1 ]] || die "Too many arguments; expected a single callsign"
CALLSIGN="${ARGS[0]:-}"

for cmd in kubectl curl jq getent certutil pk12util openssl; do
  command -v "$cmd" >/dev/null \
    || die "Required command not found: $cmd (certutil and pk12util ship with nss)"
done

PROFILE_ROOTS=(
  "$HOME/.mozilla/firefox"
  "$HOME/.var/app/org.mozilla.firefox/.mozilla/firefox"
  "$HOME/snap/firefox/common/.mozilla/firefox"
  "$HOME/.config/mozilla/firefox"
)

declare -a PROFILES=() NAMES=()
DEFAULT=""
for root in "${PROFILE_ROOTS[@]}"; do
  declare -A named=()
  for db in "$root/Profile Groups"/*.sqlite; do
    [[ -f "$db" ]] || continue
    while IFS=$'\t' read -r dir name; do
      named["$dir"]="$name"
    done < <(sqlite3 -separator $'\t' "file:$db?immutable=1" \
      'select path, name from Profiles' 2>/dev/null)
  done

  for dir in "$root"/*/; do
    dir="${dir%/}"
    [[ -f "$dir/times.json" ]] || continue
    base="${dir##*/}"
    PROFILES+=("$dir")
    NAMES+=("${named[$base]:-${base#*.}}")
  done

  if [[ -f "$root/profiles.ini" ]]; then
    ini_default="$(awk -F= '$1 == "Default" && $2 != "1" { print $2; exit }' "$root/profiles.ini")"
    [[ -n "$ini_default" && -d "$root/$ini_default" ]] && DEFAULT="$root/$ini_default"
  fi
done

declare -a LABELS=()
for i in "${!PROFILES[@]}"; do
  suffix=""
  [[ "${PROFILES[$i]}" == "$DEFAULT" ]] && suffix="  (default)"
  LABELS+=("$(printf '%-20s %s%s%s%s' \
    "${NAMES[$i]}" "$DIM" "${PROFILES[$i]}" "$suffix" "$RESET")")
done

if [[ $LIST_ONLY -eq 1 ]]; then
  [[ ${#PROFILES[@]} -gt 0 ]] || die "No Firefox profiles found"
  printf '%s\n' "${LABELS[@]}"
  exit 0
fi

if [[ -z "$CALLSIGN" ]]; then
  [[ $CLEAR -eq 1 ]] || {
    usage
    exit 1
  }
else
  [[ "$CALLSIGN" =~ ^[A-Za-z0-9._-]+$ ]] || die "Invalid callsign (allowed: A-Z a-z 0-9 . _ -)"
fi

[[ ${#PROFILES[@]} -gt 0 ]] \
  || die "No Firefox profiles found; create one in Firefox first (about:profiles)"

resolve_profile() {
  local want="$1" i base
  declare -a found=()
  for i in "${!PROFILES[@]}"; do
    base="${PROFILES[$i]##*/}"
    [[ "$want" == "${PROFILES[$i]}" || "$want" == "$base" || "$want" == "${base%%.*}" \
      || "${want,,}" == "${NAMES[$i],,}" ]] && found+=("$i")
  done
  [[ ${#found[@]} -eq 1 ]] && printf '%s' "${found[0]}"
}

if [[ -n "$WANT_PROFILE" ]]; then
  INDEX="$(resolve_profile "$WANT_PROFILE")" \
    || die "No single profile matches '$WANT_PROFILE'; run --list"
elif [[ $AUTO_YES -eq 1 || ! -t 0 ]]; then
  INDEX="$(resolve_profile "${DEFAULT:-${PROFILES[0]}}")" \
    || die "Could not resolve Firefox's default profile; pass --profile"
else
  COLUMNS=1
  PS3="Import into which profile? "
  select label in "${LABELS[@]}"; do [[ -n "$label" ]] && break; done
  [[ -n "${label:-}" ]] || die "No profile selected"
  INDEX="$((REPLY - 1))"
  PICKED=1
fi

PROFILE_DIR="${PROFILES[$INDEX]}"
PROFILE_NAME="${NAMES[$INDEX]}"
NSSDB="sql:$PROFILE_DIR"

dn() { openssl x509 -noout "-$1" 2>/dev/null | sed "s/^$1=//"; }
common_name() {
  openssl x509 -noout -subject -nameopt multiline 2>/dev/null \
    | sed -n 's/^ *commonName *= *//p' | head -n1
}

title "Profile"
detail "$PROFILE_NAME  ${DIM}$PROFILE_DIR${RESET}"
PROFILE_ID="${PROFILE_DIR##*/}"
[[ $PICKED -eq 1 ]] && detail "${DIM}skip this next time with -p ${PROFILE_ID%%.*}${RESET}"

LOCK="$(readlink "$PROFILE_DIR/lock" 2>/dev/null || true)"
if [[ -n "$LOCK" ]] && kill -0 "${LOCK##*+}" 2>/dev/null; then
  warn "Firefox has this profile open; close that window if the import below fails"
fi

[[ -f "$PROFILE_DIR/cert9.db" ]] || certutil -N -d "$NSSDB" --empty-password </dev/null \
  || die "Could not initialise the certificate database"

nss() { certutil -d "$NSSDB" "$@" </dev/null; }

forget() {
  local attempt
  for attempt in 1 2 3; do
    nss -L -n "$1" >/dev/null 2>&1 || return 0
    nss -F -n "$1" >/dev/null 2>&1 || true
    nss -L -n "$1" >/dev/null 2>&1 || return 0
    nss -D -n "$1" >/dev/null 2>&1 || return 1
  done
  return 1
}

scan() {
  local predicate="$1" nick pem subject issuer cn
  declare -a nicks=()
  while IFS= read -r nick; do
    [[ -n "$nick" ]] && nicks+=("$nick")
  done < <(nss -L 2>/dev/null \
    | grep -v -e '^$' -e 'Certificate Nickname' -e 'SSL,S/MIME,JAR/XPI' \
    | sed -E 's/[[:space:]]+$//; s/[[:space:]]+[a-zA-Z]*,[a-zA-Z]*,[a-zA-Z]*$//')

  MATCHES=()
  for nick in "${nicks[@]}"; do
    pem="$(nss -L -n "$nick" -a 2>/dev/null)" || continue
    subject="$(dn subject <<<"$pem")"
    issuer="$(dn issuer <<<"$pem")"
    cn="$(common_name <<<"$pem")"
    "$predicate" "$subject" "$issuer" "$cn" || continue
    MATCHES+=("$nick"$'\t'"$subject")
  done
}

remove() {
  local entry nick subject
  for entry in "$@"; do
    nick="${entry%%$'\t'*}"
    subject="${entry#*$'\t'}"
    if forget "$nick"; then
      detail "removed $nick  ${DIM}$subject${RESET}"
    else
      warn "could not remove $nick"
    fi
  done
}

pvarki() {
  [[ "$1" == *"O=PVARKI"* || "$2" == *"O=PVARKI"* ]] || return 1
  [[ -z "$CLEAR_MATCH" ]] \
    || [[ "${1,,}" == *"${CLEAR_MATCH,,}"* || "${2,,}" == *"${CLEAR_MATCH,,}"* ]]
}

same_callsign() { [[ -n "$3" && "${3,,}" == "${PURGE_CALLSIGN,,}" ]]; }

if [[ $CLEAR -eq 1 ]]; then
  title "Clearing OpenDefence certificates${CLEAR_MATCH:+ matching '$CLEAR_MATCH'}"
  scan pvarki
  if [[ ${#MATCHES[@]} -eq 0 ]]; then
    detail "nothing to remove"
  else
    printf '%s\n' "${MATCHES[@]}" | sed -E 's/.*(OU|CN)=([^,]*).*/\2/' | sort | uniq -c \
      | while read -r count name; do detail "$count  $name"; done
    confirm "remove ${#MATCHES[@]} certificate(s) from '$PROFILE_NAME'"
    remove "${MATCHES[@]}"
  fi
fi

if [[ -z "$CALLSIGN" ]]; then
  exit 0
fi

KUBECTL=(kubectl)
[[ -n "$KUBE_CONTEXT" ]] && KUBECTL+=(--context "$KUBE_CONTEXT")
kc() { "${KUBECTL[@]}" -n "$NAMESPACE" "$@"; }
rmapi() { kc exec deployment/rmapi -c rmapi -- "$@"; }

kc get deployment rmapi >/dev/null || die "Cannot read the rmapi deployment in '$NAMESPACE'"

if [[ -z "$HOST" ]]; then
  for name in $(kc get certificate public-tls -o jsonpath='{.spec.dnsNames[*]}' 2>/dev/null); do
    [[ "$name" == *.localhost || "$name" == \** ]] && continue
    HOST="$name"
    break
  done
fi
[[ -n "$HOST" ]] || die "Could not determine the deployment host; set HOST"
BASE_URL="https://$HOST"
getent hosts "$HOST" >/dev/null \
  || die "$HOST does not resolve; add the local hostnames to /etc/hosts (see the README)"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CERT_DIR="$REPO_ROOT/.build/certs"
mkdir -p "$CERT_DIR"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

CURL=(curl --silent --show-error --insecure
  --retry 3 --retry-connrefused --connect-timeout 5 --max-time 60)

api() {
  local status out="$WORK/api.json"
  declare -a auth=()
  [[ -n "${3:-}" ]] && auth=(-H "Authorization: Bearer $3")
  status="$("${CURL[@]}" -o "$out" -w '%{http_code}' -X POST "$BASE_URL/api/v1/$1" \
    -H 'Content-Type: application/json' "${auth[@]}" -d "$2")"
  [[ "$status" == 2?? ]] || die "POST /api/v1/$1 failed (HTTP $status): $(<"$out")"
  cat "$out"
}

title "Deployment"
detail "namespace  $NAMESPACE"
detail "url        $BASE_URL"
detail "callsign   $CALLSIGN"

title "Issuing the client certificate"
CODE="$(rmapi rasenmaeher_api addcode | awk 'NF { code = $0 } END { print code }' | tr -d '[:space:]')" \
  || die "Could not generate a login code"
[[ -n "$CODE" ]] || die "rmapi returned an empty login code"
ADMIN_JWT="$(api token/code/exchange "{\"code\":\"$CODE\"}" | jq -er .jwt)" \
  || die "Could not exchange the login code"
EXCHANGE_CODE="$(api firstuser/add-admin "{\"callsign\":\"$CALLSIGN\"}" "$ADMIN_JWT" | jq -er .jwt_exchange_code)" \
  || die "Could not create '$CALLSIGN'; the callsign may already be taken"
USER_JWT="$(api token/code/exchange "{\"code\":\"$EXCHANGE_CODE\"}" | jq -er .jwt)" \
  || die "Could not exchange the enrollment code"

PFX_PATH="$CERT_DIR/$CALLSIGN.pfx"
"${CURL[@]}" -fo "$PFX_PATH" -H "Authorization: Bearer $USER_JWT" \
  "$BASE_URL/api/v1/enduserpfx/$CALLSIGN.pfx" || die "Certificate download failed"
[[ -s "$PFX_PATH" ]] || die "The certificate came out empty"
detail "$PFX_PATH"

PURGE_CALLSIGN="$CALLSIGN"
scan same_callsign
remove "${MATCHES[@]}"

openssl pkcs12 -in "$PFX_PATH" -passin "pass:$CALLSIGN" -nodes -clcerts -out "$WORK/leaf.pem" \
  && openssl pkcs12 -export -in "$WORK/leaf.pem" -name "$CALLSIGN" \
    -passout "pass:$CALLSIGN" -out "$WORK/leaf.pfx" \
  || die "Could not read the certificate bundle (passphrase '$CALLSIGN')"

pk12util -i "$WORK/leaf.pfx" -d "$NSSDB" -W "$CALLSIGN" -K "" >/dev/null </dev/null \
  || die "Import failed (passphrase '$CALLSIGN')"
nss -L -n "$CALLSIGN" >/dev/null 2>&1 \
  || die "The certificate is not in the database after import"
detail "imported as '$CALLSIGN'"

# Start firefox
if [[ $OPEN_BROWSER -eq 1 ]] && ! command -v firefox >/dev/null; then
  warn "firefox is not in PATH"
  OPEN_BROWSER=0
fi

if [[ $OPEN_BROWSER -eq 1 ]]; then
  firefox --profile "$PROFILE_DIR" --new-window "$BASE_URL" >/dev/null 2>&1 &
  disown
fi

title "Enrolled $CALLSIGN"
[[ $OPEN_BROWSER -eq 1 ]] && detail "opening  $BASE_URL"
detail "profile  $PROFILE_NAME"
