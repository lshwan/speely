#!/bin/bash
# Builds the server image, pushes it as <git sha> and as the release tag, and restarts the VM's
# server over IAP SSH. Builds exactly the committed HEAD, never the working tree.
set -euo pipefail

infra_directory="$(cd "$(dirname "$0")/.." && pwd)"
terraform_output() { terraform -chdir="$infra_directory" output -raw "$1"; }

image="$(terraform_output server_image)"
release_tag="$(terraform_output release_tag)"
instance="$(terraform_output instance_name)"
zone="$(terraform_output instance_zone)"
revision="$(git -C "$infra_directory/.." rev-parse --short=12 HEAD)"

# The public privacy pages must not reach production with a fact the user has not filled in.
if git -C "$infra_directory/.." grep -q -F '[확인 필요' HEAD -- server/policy-pages; then
  echo "server/policy-pages/ still has [확인 필요] placeholders at HEAD; fill them before deploying." >&2
  exit 1
fi

gcloud auth configure-docker "${image%%/*}" --quiet
git -C "$infra_directory/.." archive --format=tar HEAD | docker build --platform linux/amd64 --build-arg SPEELY_RELEASE="$revision" -t "${image}:${revision}" -
docker push "${image}:${revision}"
docker tag "${image}:${revision}" "${image}:${release_tag}"
docker push "${image}:${release_tag}"

gcloud compute ssh "$instance" --zone "$zone" --tunnel-through-iap \
  --command "sudo systemctl restart speely-server.service && sudo systemctl is-active speely-server.service"

echo "Deployed ${image}:${revision}"
