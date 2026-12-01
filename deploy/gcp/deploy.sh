#!/usr/bin/env bash
# Deploy SPOT to Google Cloud Run (#415; deploy/gcp/README.md), from Cloud Shell:
#
#   ./deploy/gcp/deploy.sh        # the first time, and for every update
#
# It asks for what it needs: the project, the region, and the three secrets, which it keeps in
# Secret Manager. On a later run, Enter keeps a secret as it is. Google's buildpacks build SPOT
# from this folder in the cloud (no Docker), and Cloud Run runs one instance of it. At the end it
# asks the new server's health check whether SPOT and its database answer.
#
# SPOT_PROJECT and SPOT_REGION skip those questions.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.." # the repository: what Cloud Run builds

# One SPOT per project. The secrets' names are fixed, so a second service would read the first
# one's, and typing its own would replace them (#440). Other teams try SPOT on Team 3061's demo.
SERVICE="spot"
NODE_MAJOR="$(cat .nvmrc)"
# Each secret: the variable SPOT reads, and the Secret Manager secret that holds it.
SECRETS="MONGODB_URI:spot-mongodb-uri SPOT_ADMIN_PASSWORD:spot-admin-password TBA_API_KEY:spot-tba-api-key"

say() { printf '\n== %s\n' "$*"; }
fail() {
  printf '\n%s\n' "$*" >&2
  exit 1
}

# ask VAR "question" [default]: a line of input, or the default when it is empty.
ask() {
  local answer=""
  IFS= read -r -p "$2${3:+ [$3]}: " answer || fail "No answer to: $2"
  printf -v "$1" '%s' "${answer:-${3:-}}"
}

# ask_secret VAR "question": a line of input, not shown as it is typed. Empty means keep.
ask_secret() {
  local answer=""
  IFS= read -r -s -p "$2: " answer || fail "No answer to: $2"
  echo >&2
  printf -v "$1" '%s' "$answer"
}

# What is wrong with a secret's value, or nothing.
problem_with() {
  local uri='^mongodb(\+srv)?://' named='^mongodb(\+srv)?://[^/]+/[^/?]+'
  case "$1" in
  MONGODB_URI)
    if ! [[ "$2" =~ $uri ]]; then
      echo "It starts with mongodb+srv://. Copy it from Atlas: the cluster's Connect, then Drivers."
    elif [[ "$2" == *"<"* ]]; then
      echo "It still has a placeholder such as <db_password>: put in the database user's name and password."
    elif ! [[ "$2" =~ $named ]]; then
      echo "It names no database, so SPOT would keep its data in one named test. Add spot after mongodb.net/, as in ...mongodb.net/spot?retryWrites=true"
    fi
    ;;
  SPOT_ADMIN_PASSWORD)
    [ "${#2}" -ge 8 ] || echo "Use at least 8 characters."
    ;;
  TBA_API_KEY)
    [ "${#2}" -ge 16 ] || echo "That is shorter than a TBA key. Copy it from thebluealliance.com, Account."
    ;;
  esac
}

# What to type for each secret, the first time.
what_is() {
  case "$1" in
  MONGODB_URI) echo "the connection string from Atlas, ending in /spot?..." ;;
  SPOT_ADMIN_PASSWORD) echo "a password the scouting admins will type, at least 8 characters" ;;
  TBA_API_KEY) echo "your read API key from thebluealliance.com, Account" ;;
  esac
}

has_secret() {
  gcloud secrets versions list "$1" --filter=state:enabled --format='value(name.basename())' \
    --limit=1 2>/dev/null | grep -q .
}

# Store a new version, and destroy the older ones: Cloud Run reads the newest (:latest), and only
# six versions are free.
put_secret() {
  local kept v
  gcloud secrets describe "$1" >/dev/null 2>&1 ||
    gcloud secrets create "$1" --replication-policy=automatic >/dev/null
  kept="$(printf '%s' "$2" | gcloud secrets versions add "$1" --data-file=- \
    --format='value(name.basename())')"
  for v in $(gcloud secrets versions list "$1" --filter=state:enabled \
    --format='value(name.basename())'); do
    [ "$v" = "$kept" ] || gcloud secrets versions destroy "$v" --secret="$1" --quiet >/dev/null
  done
}

command -v gcloud >/dev/null || fail "There is no gcloud here. Run this in Cloud Shell: https://shell.cloud.google.com"

# --------------------------------------------------------------------- the project and region

PROJECT="${SPOT_PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}"
if [ -z "$PROJECT" ] || [ "$PROJECT" = "(unset)" ]; then
  echo "Your projects:"
  gcloud projects list --format='table(projectId,name)' || true
  ask PROJECT "The project ID to deploy to"
fi
[ -n "$PROJECT" ] || fail "A project ID is needed."
export CLOUDSDK_CORE_PROJECT="$PROJECT" # every gcloud command below uses it

REGION="${SPOT_REGION:-}"
if [ -z "$REGION" ]; then
  REGION="$(gcloud config get-value run/region 2>/dev/null || true)"
  [ -n "$REGION" ] && [ "$REGION" != "(unset)" ] || REGION="us-central1"
  ask REGION "The region (use the same one every time)" "$REGION"
fi
gcloud config set run/region "$REGION" --quiet >/dev/null 2>&1 || true

ask OK "Deploy SPOT to project $PROJECT, region $REGION, as service $SERVICE? (y/n)" "y"
case "$OK" in y | Y | yes | Yes) ;; *) fail "Nothing was changed." ;; esac

# --------------------------------------------------------------------- the services and roles

say "Turning on Cloud Run, Cloud Build, Artifact Registry and Secret Manager"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com secretmanager.googleapis.com --quiet ||
  fail "Could not turn them on. Is billing linked to the project? https://console.cloud.google.com/billing"

# Cloud Build builds SPOT, and Cloud Run runs it, as the Compute Engine default service account.
NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
RUNNER="$NUMBER-compute@developer.gserviceaccount.com"
for i in $(seq 1 24); do
  gcloud iam service-accounts describe "$RUNNER" >/dev/null 2>&1 && break
  [ "$i" -lt 24 ] || fail "The service account $RUNNER did not appear. Is billing linked to the project?"
  sleep 5
done
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$RUNNER" \
  --role=roles/run.builder --condition=None --quiet >/dev/null

# --------------------------------------------------------------------- the secrets

say "The secrets (Secret Manager; never in the repository)"
echo "In Atlas, Network Access must allow access from anywhere (0.0.0.0/0): Cloud Run has no fixed"
echo "address. The database user's password protects the data, so make it long."
for pair in $SECRETS; do
  name="${pair%%:*}"
  secret="${pair#*:}"
  set=no
  has_secret "$secret" && set=yes
  while :; do
    if [ "$set" = yes ]; then
      ask_secret value "$name is set. Press Enter to keep it, or type a new one"
      [ -n "$value" ] || break
    else
      ask_secret value "$name ($(what_is "$name"))"
      [ -n "$value" ] || {
        echo "$name is needed." >&2
        continue
      }
    fi
    problem="$(problem_with "$name" "$value")"
    if [ -n "$problem" ]; then
      echo "$problem" >&2
      continue
    fi
    put_secret "$secret" "$value"
    echo "$name saved."
    break
  done
  gcloud secrets add-iam-policy-binding "$secret" --member="serviceAccount:$RUNNER" \
    --role=roles/secretmanager.secretAccessor --condition=None --quiet >/dev/null
done

# --------------------------------------------------------------------- the deploy

say "Building and deploying SPOT (5 to 10 minutes)"
# Why each setting is what it is: deploy/gcp/README.md, "Why the settings are what they are".
gcloud run deploy "$SERVICE" --source . --region "$REGION" --quiet \
  --allow-unauthenticated \
  --max-instances 1 --min-instances 0 \
  --concurrency 1000 --timeout 3600 \
  --cpu 1 --memory 1Gi --cpu-boost \
  --set-env-vars NODE_ENV=production,NEXT_MANUAL_SIG_HANDLE=true \
  --set-secrets MONGODB_URI=spot-mongodb-uri:latest,SPOT_ADMIN_PASSWORD=spot-admin-password:latest,TBA_API_KEY=spot-tba-api-key:latest \
  --set-build-env-vars "GOOGLE_NODEJS_VERSION=$NODE_MAJOR.x.x,MONGOMS_DISABLE_POSTINSTALL=1"

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"

say "Asking $URL/api/health"
body=""
for _ in $(seq 1 24); do
  body="$(curl -sS --max-time 15 "$URL/api/health" 2>/dev/null || true)"
  case "$body" in *'"database":'*) break ;; esac
  sleep 5
done
case "$body" in
*'"database":"ok"'*)
  say "SPOT is running at $URL"
  ;;
*'"database":'*)
  echo "SPOT answers, but its database does not: $body" >&2
  echo "deploy/gcp/README.md, \"When the database does not answer\", says what to fix; then run this again." >&2
  ;;
*)
  fail "SPOT did not answer at $URL/api/health within 2 minutes. Its logs are in the console: Cloud Run, $SERVICE, Logs."
  ;;
esac
echo "Sign in at $URL/admin with the admin password, and create the event."
echo "Then check it through Google's front end (deploy/gcp/README.md, step 4):"
if [ ! -x node_modules/.bin/tsx ]; then
  echo "  nvm install 24 && MONGOMS_DISABLE_POSTINSTALL=1 npm ci    # once: the check's tools"
fi
echo "  read -rs SPOT_ADMIN_PASSWORD && export SPOT_ADMIN_PASSWORD"
echo "  npm run deploy:check -- $URL"
