#!/bin/sh
# 生成 .env：复制 .env.example，并为 DB_PASS、BUS_SIGNING_KEY 填入随机值。
# 已有 .env 时不做任何修改。
set -e
cd "$(dirname "$0")"
if [ -e .env ]; then
    echo ".env 已存在，未修改。" >&2
    exit 1
fi
rand() { openssl rand -hex 32; }
sed -e "s/^DB_PASS=$/DB_PASS=$(rand)/" \
    -e "s/^BUS_SIGNING_KEY=$/BUS_SIGNING_KEY=$(rand)/" \
    .env.example > .env
chmod 600 .env
mkdir -p data data-private
echo "已生成 .env。请继续填写 TAG、CLIENT_TAG、PUBLIC_URL、OWNER_LOGIN、OWNER_PASS。"
