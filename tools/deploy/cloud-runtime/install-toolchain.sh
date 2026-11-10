#!/usr/bin/env bash
set -euo pipefail
umask 077
export DEBIAN_FRONTEND=noninteractive
test -s /etc/ssl/certs/ca-certificates.crt
for apt_source in /etc/apt/sources.list /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources; do
  test -f "$apt_source" || continue
  sed -i -e 's|http://archive.ubuntu.com/ubuntu|https://archive.ubuntu.com/ubuntu|g' -e 's|http://security.ubuntu.com/ubuntu|https://security.ubuntu.com/ubuntu|g' "$apt_source"
done
apt_options=(-o APT::Update::Error-Mode=any -o Acquire::Retries=2 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=40)
apt-get "${apt_options[@]}" update -qq
apt-get "${apt_options[@]}" install -y -qq ca-certificates curl git python3 unzip xz-utils libicu74
install -d -m 700 /run/veyviz-private /tools/bin /tools/archives
cd /tools/archives
curl --fail --silent --show-error --location -o node.tar.xz https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-x64.tar.xz
curl --fail --silent --show-error --location -o node.sha256 https://nodejs.org/dist/v22.14.0/SHASUMS256.txt
awk '$2=="node-v22.14.0-linux-x64.tar.xz" {print $1"  node.tar.xz"}' node.sha256 | sha256sum --check --strict
tar -xf node.tar.xz --strip-components=1 -C /tools
# Write-only owner secrets and marked dynamic collections require Terraform >=1.11.
curl --fail --silent --show-error --location -o terraform.zip https://releases.hashicorp.com/terraform/1.11.4/terraform_1.11.4_linux_amd64.zip
printf '%s  terraform.zip\n' '1ce994251c00281d6845f0f268637ba50c0005657eb3cf096b92f753b42ef4dc' | sha256sum --check --strict
unzip -oq terraform.zip terraform -d /tools/bin
/tools/bin/terraform version -json > /tools/terraform-version.actual.json
/tools/bin/node -e 'const fs=require("node:fs"),assert=require("node:assert/strict"),version=JSON.parse(fs.readFileSync("/tools/terraform-version.actual.json","utf8"));assert.equal(version.terraform_version,"1.11.4");assert.equal(version.platform,"linux_amd64");'
curl --fail --silent --show-error --location -o helm.tar.gz https://get.helm.sh/helm-v4.1.4-linux-amd64.tar.gz
curl --fail --silent --show-error --location -o helm.sha256 https://get.helm.sh/helm-v4.1.4-linux-amd64.tar.gz.sha256sum
awk '{print $1"  helm.tar.gz"}' helm.sha256 | sha256sum --check --strict
tar -xzf helm.tar.gz linux-amd64/helm
install -m 700 linux-amd64/helm /tools/bin/helm
/tools/bin/node --version
/tools/bin/terraform version
/tools/bin/helm version --short
/tools/bin/npm install --prefix /tools/deps --no-save --ignore-scripts js-yaml@4.1.1 yaml@2.9.1 @nestjs/common@11.1.6 reflect-metadata@0.2.2
test ! -e /workspace/node_modules
ln -s /tools/deps/node_modules /workspace/node_modules
