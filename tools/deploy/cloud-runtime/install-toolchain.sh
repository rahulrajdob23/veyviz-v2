#!/usr/bin/env bash
set -euo pipefail
umask 077
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl git python3 unzip xz-utils libicu74
install -d -m 700 /run/veyviz-private /tools/bin /tools/archives
cd /tools/archives
curl --fail --silent --show-error --location -o node.tar.xz https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-x64.tar.xz
curl --fail --silent --show-error --location -o node.sha256 https://nodejs.org/dist/v22.14.0/SHASUMS256.txt
awk '$2=="node-v22.14.0-linux-x64.tar.xz" {print $1"  node.tar.xz"}' node.sha256 | sha256sum --check --strict
tar -xf node.tar.xz --strip-components=1 -C /tools
curl --fail --silent --show-error --location -o terraform.zip https://releases.hashicorp.com/terraform/1.9.8/terraform_1.9.8_linux_amd64.zip
curl --fail --silent --show-error --location -o terraform.sha256 https://releases.hashicorp.com/terraform/1.9.8/terraform_1.9.8_SHA256SUMS
awk '$2=="terraform_1.9.8_linux_amd64.zip" {print $1"  terraform.zip"}' terraform.sha256 | sha256sum --check --strict
unzip -oq terraform.zip terraform -d /tools/bin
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
