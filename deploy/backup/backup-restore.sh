#!/usr/bin/env bash
# SaviorBill 备份与恢复。
#
# 思路和菜单结构参考 distillium/remnawave-backup-restore（MIT License,
# Copyright (c) 2025 distillium），按 SaviorBill 的 Docker Compose 栈重写，
# 不依赖具体的部署方式（setup.sh、1Panel 或手写的编排都可以）：
#
#   备份：数据库（pg_dump）、billing 挂载的数据目录和私有目录（主密钥）、
#         编排目录里的 .env、编排文件和 Caddy 配置；可选 age 加密，
#         保存在本机并上传到 Telegram 或 S3，按天数清理旧备份；
#   恢复：从本机、S3 或指定路径选备份，恢复全部、只恢复数据库或只恢复文件；
#   定时：写 /etc/cron.d/sb-backup-restore。
#
# 安装：bash backup-restore.sh install，之后用 sb-backup 打开菜单；
# 定时任务调用 sb-backup backup，不交互。

set -Eeuo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

VERSION="1.0.0"
INSTALL_DIR="/opt/sb-backup-restore"
CONFIG_FILE="$INSTALL_DIR/config.env"
LOG_FILE="$INSTALL_DIR/logs/sb-backup.log"
LOCK_FILE="/run/sb-backup-restore.lock"
CRON_FILE="/etc/cron.d/sb-backup-restore"
SYMLINK_PATH="/usr/local/bin/sb-backup"
AGE_VERSION="v1.2.1"
AWS_IMAGE="amazon/aws-cli:2.22.35"
TG_MAX_BYTES=$((50 * 1024 * 1024))
ARCHIVE_PREFIX="saviorbill_backup_"
# 编排目录里随备份保存的配置文件，存在哪些就保存哪些。
STACK_CONFIGS=(.env docker-compose.yml docker-compose.yaml compose.yml compose.yaml Caddyfile caddy.d)

# 配置项（config.env 覆盖这些默认值）。STACK_DIR 为空时安装时自动查找。
STACK_DIR=""
BACKUP_DIR="$INSTALL_DIR/backup"
INCLUDE_MEDIA="true"
RETAIN_DAYS="7"
UPLOAD_METHOD="none"
TG_BOT_TOKEN=""
TG_CHAT_ID=""
TG_THREAD_ID=""
S3_ENDPOINT=""
S3_REGION="auto"
S3_BUCKET=""
S3_PREFIX=""
S3_ACCESS_KEY=""
S3_SECRET_KEY=""
S3_RETAIN_DAYS="30"
ENCRYPT_PUBLIC_KEY=""
CRON_TIMES=""

if [[ -t 1 ]]; then
  RED=$'\e[31m' GREEN=$'\e[32m' YELLOW=$'\e[33m' CYAN=$'\e[36m' GRAY=$'\e[90m' BOLD=$'\e[1m' RESET=$'\e[0m'
else
  RED="" GREEN="" YELLOW="" CYAN="" GRAY="" BOLD="" RESET=""
fi

INTERACTIVE=false
[[ -t 0 ]] && INTERACTIVE=true

# 临时目录和私钥文件在进程退出时统一清理，出错退出也不留下。
TMP_DIRS=()
AGE_KEY_FILE=""
# 意外失败（不是 die 主动退出）时说明在哪一行，避免脚本无提示退出。
ERR_LINE=""
REPORTED=false
on_exit() {
  local rc=$? d
  for d in "${TMP_DIRS[@]}"; do rm -rf "$d"; done
  [[ -n "$AGE_KEY_FILE" ]] && rm -f "$AGE_KEY_FILE"
  if [[ $rc -ne 0 ]] && ! $REPORTED; then
    err "第 ${ERR_LINE:-?} 行执行失败，已中止。"
  fi
  return 0
}
trap on_exit EXIT
trap 'ERR_LINE=${ERR_LINE:-$LINENO}' ERR

# ---------------------------------------------------------------------------
# 输出、日志、配置
# ---------------------------------------------------------------------------

log() {
  mkdir -p "$(dirname "$LOG_FILE")"
  printf '%s [%s] %s\n' "$(date '+%F %T')" "$1" "$2" >>"$LOG_FILE"
}

info() { echo "${CYAN}›${RESET} $*"; }
ok() { echo "${GREEN}✓${RESET} $*"; }
warn() { echo "${YELLOW}!${RESET} $*"; log WARN "$*"; }
err() { echo "${RED}✗${RESET} $*" >&2; log ERROR "$*"; }

die() {
  err "$*"
  REPORTED=true
  exit 1
}

ask() {
  # ask 变量名 提示 [默认值]
  local __var="$1" __prompt="$2" __def="${3:-}" __ans
  if [[ -n "$__def" ]]; then
    read -rp "$__prompt [$__def]: " __ans || true
    __ans="${__ans:-$__def}"
  else
    read -rp "$__prompt: " __ans || true
  fi
  printf -v "$__var" '%s' "$__ans"
}

ask_secret() {
  local __var="$1" __prompt="$2" __ans
  read -rsp "$__prompt: " __ans || true
  echo
  printf -v "$__var" '%s' "$__ans"
}

confirm() {
  local __ans
  read -rp "$1 [y/N]: " __ans || true
  [[ "$__ans" =~ ^[yY]$ ]]
}

pause() {
  $INTERACTIVE && read -rp "按回车返回…" _ || true
}

human_size() {
  numfmt --to=iec --suffix=B "${1:-0}" 2>/dev/null || echo "${1:-0}B"
}

file_size() {
  stat -c %s "$1" 2>/dev/null || echo 0
}

load_config() {
  # shellcheck disable=SC1090
  [[ -f "$CONFIG_FILE" ]] && source "$CONFIG_FILE"
  return 0
}

save_config() {
  mkdir -p "$INSTALL_DIR"
  local tmp k
  tmp=$(mktemp "$INSTALL_DIR/.config.XXXXXX")
  {
    echo "# sb-backup-restore 配置，由脚本维护；含密钥，权限 600。"
    for k in STACK_DIR BACKUP_DIR INCLUDE_MEDIA RETAIN_DAYS UPLOAD_METHOD \
      TG_BOT_TOKEN TG_CHAT_ID TG_THREAD_ID S3_ENDPOINT S3_REGION S3_BUCKET S3_PREFIX \
      S3_ACCESS_KEY S3_SECRET_KEY S3_RETAIN_DAYS ENCRYPT_PUBLIC_KEY CRON_TIMES; do
      printf '%s=%q\n' "$k" "${!k}"
    done
  } >"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$CONFIG_FILE"
}

require_root() {
  [[ $EUID -eq 0 ]] || die "请用 root 运行。"
}

take_lock() {
  exec 9>"$LOCK_FILE"
  flock -n 9 || die "已有备份或恢复正在进行。"
}

# ---------------------------------------------------------------------------
# Docker 编排
# ---------------------------------------------------------------------------

compose() {
  (cd "$STACK_DIR" && docker compose "$@")
}

has_compose_file() {
  local f
  for f in docker-compose.yml docker-compose.yaml compose.yml compose.yaml; do
    [[ -f "$1/$f" ]] && return 0
  done
  return 1
}

# 先按运行中 billing 容器的 compose 标签找编排目录，再试常见位置。
detect_stack_dir() {
  local dir
  dir=$(docker ps -a --filter label=com.docker.compose.service=billing \
    --format '{{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null | head -n 1) || true
  if [[ -n "$dir" ]] && has_compose_file "$dir"; then
    echo "$dir"
    return 0
  fi
  for dir in /opt/saviorbill /opt/1panel/docker/compose/saviorbill; do
    has_compose_file "$dir" && {
      echo "$dir"
      return 0
    }
  done
  return 1
}

check_stack() {
  command -v docker >/dev/null || die "没有找到 docker。"
  docker compose version >/dev/null 2>&1 || die "没有找到 docker compose 插件。"
  [[ -n "$STACK_DIR" ]] || die "还没有设置编排目录，请在“设置”里填写。"
  has_compose_file "$STACK_DIR" || die "编排目录里没有编排文件：$STACK_DIR，请在“设置”里修改。"
}

service_container() {
  compose ps -aq "$1" 2>/dev/null | head -n 1 || true
}

container_env() {
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1" | sed -n "s/^$2=//p" | head -n 1
}

# 数据库用户和库名取自 db 容器的环境变量，与编排里的 DB_USER / DB_NAME 一致。
db_identity() {
  local cid="$1" user name
  user=$(container_env "$cid" POSTGRES_USER)
  user="${user:-postgres}"
  name=$(container_env "$cid" POSTGRES_DB)
  echo "$user ${name:-$user}"
}

wait_db_ready() {
  local cid="$1" user="$2" i
  for i in $(seq 1 60); do
    docker exec "$cid" pg_isready -q -U "$user" >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

# billing 容器里某个挂载点在宿主机上的目录；编排可能用 DATA_HOST_DIR 改过位置。
mount_source() {
  local cid
  cid=$(service_container billing)
  [[ -n "$cid" ]] || return 0
  docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$1\"}}{{.Source}}{{end}}{{end}}" "$cid" 2>/dev/null || true
}

# 数据目录和私有目录写到 DATA_DIR、PRIVATE_DIR。
resolve_data_dirs() {
  DATA_DIR=$(mount_source /app/data)
  PRIVATE_DIR=$(mount_source /app/private)
  DATA_DIR="${DATA_DIR:-$STACK_DIR/data}"
  PRIVATE_DIR="${PRIVATE_DIR:-$STACK_DIR/data-private}"
}

app_version() {
  local cid
  cid=$(service_container billing)
  [[ -n "$cid" ]] || {
    echo "unknown"
    return 0
  }
  docker inspect -f '{{.Config.Image}}' "$cid" 2>/dev/null || echo "unknown"
}

# ---------------------------------------------------------------------------
# age 加密
# ---------------------------------------------------------------------------

install_age() {
  command -v age >/dev/null && command -v age-keygen >/dev/null && return 0
  info "安装 age…"
  if command -v apt-get >/dev/null; then
    apt-get install -y -qq age >/dev/null 2>&1 || true
  fi
  command -v age >/dev/null && command -v age-keygen >/dev/null && return 0
  local arch tmp
  case "$(uname -m)" in
    x86_64 | amd64) arch="amd64" ;;
    aarch64 | arm64) arch="arm64" ;;
    *) return 1 ;;
  esac
  tmp=$(mktemp -d)
  TMP_DIRS+=("$tmp")
  curl -fsSL "https://github.com/FiloSottile/age/releases/download/${AGE_VERSION}/age-${AGE_VERSION}-linux-${arch}.tar.gz" -o "$tmp/age.tgz" &&
    tar -xzf "$tmp/age.tgz" -C "$tmp" &&
    install -m 755 "$tmp/age/age" "$tmp/age/age-keygen" /usr/local/bin/
}

# 私钥只在恢复时临时输入，不写进配置；读到临时文件，退出时删除。
read_age_private_key() {
  install_age || die "安装 age 失败。"
  AGE_KEY_FILE=$(mktemp)
  chmod 600 "$AGE_KEY_FILE"
  local src
  echo "备份已加密。输入私钥文件路径，或直接粘贴私钥（AGE-SECRET-KEY-…）："
  read -rsp "> " src || true
  echo
  if [[ -f "$src" ]]; then
    cat "$src" >"$AGE_KEY_FILE"
  else
    printf '%s\n' "$src" >"$AGE_KEY_FILE"
  fi
  grep -q '^AGE-SECRET-KEY-' "$AGE_KEY_FILE" || die "不是有效的 age 私钥。"
}

# ---------------------------------------------------------------------------
# Telegram
# ---------------------------------------------------------------------------

tg_ready() {
  [[ -n "$TG_BOT_TOKEN" && -n "$TG_CHAT_ID" ]]
}

tg_message() {
  tg_ready || return 0
  local args=(--form-string "chat_id=$TG_CHAT_ID" --form-string "text=$1")
  [[ -n "$TG_THREAD_ID" ]] && args+=(--form-string "message_thread_id=$TG_THREAD_ID")
  curl -fsS --connect-timeout 10 --max-time 30 "${args[@]}" \
    "https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage" >/dev/null 2>&1 || warn "Telegram 通知发送失败。"
}

tg_document() {
  local file="$1" caption="$2" attempt
  local args=(--form-string "chat_id=$TG_CHAT_ID" -F "document=@$file" --form-string "caption=$caption")
  [[ -n "$TG_THREAD_ID" ]] && args+=(--form-string "message_thread_id=$TG_THREAD_ID")
  for attempt in 1 2 3; do
    curl -fsS --connect-timeout 10 --max-time 600 "${args[@]}" \
      "https://api.telegram.org/bot${TG_BOT_TOKEN}/sendDocument" >/dev/null 2>&1 && return 0
    [[ $attempt -lt 3 ]] && sleep 5
  done
  return 1
}

# ---------------------------------------------------------------------------
# S3（用 aws-cli 镜像，宿主机不需要安装）
# ---------------------------------------------------------------------------

s3_ready() {
  [[ -n "$S3_ENDPOINT" && -n "$S3_BUCKET" && -n "$S3_ACCESS_KEY" && -n "$S3_SECRET_KEY" ]]
}

# s3 挂载目录 aws-cli参数…；挂载目录在容器里是 /work。
s3() {
  local dir="$1"
  shift
  docker run --rm -i \
    -e AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" \
    -e AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" \
    -e AWS_DEFAULT_REGION="${S3_REGION:-auto}" \
    -e AWS_REQUEST_CHECKSUM_CALCULATION=when_required \
    -e AWS_RESPONSE_CHECKSUM_VALIDATION=when_required \
    -v "$dir:/work" -w /work \
    "$AWS_IMAGE" --endpoint-url "$S3_ENDPOINT" "$@"
}

s3_key_prefix() {
  echo "${S3_PREFIX:+${S3_PREFIX%/}/}"
}

s3_upload() {
  local file="$1"
  s3 "$(dirname "$file")" s3 cp --only-show-errors "/work/$(basename "$file")" \
    "s3://${S3_BUCKET}/$(s3_key_prefix)$(basename "$file")"
}

# 输出：日期 时间 大小 文件名，按时间倒序。
s3_list() {
  s3 "$INSTALL_DIR" s3 ls "s3://${S3_BUCKET}/$(s3_key_prefix)" 2>/dev/null |
    awk -v p="$ARCHIVE_PREFIX" '$4 ~ "^"p {print}' | sort -r || true
}

s3_download() {
  local name="$1" dest_dir="$2"
  s3 "$dest_dir" s3 cp --only-show-errors "s3://${S3_BUCKET}/$(s3_key_prefix)$name" "/work/$name"
}

s3_cleanup() {
  [[ "${S3_RETAIN_DAYS:-0}" -gt 0 ]] || return 0
  local cutoff line day name removed=0
  cutoff=$(date -d "-${S3_RETAIN_DAYS} days" +%F)
  while IFS= read -r line; do
    day=$(awk '{print $1}' <<<"$line")
    name=$(awk '{print $4}' <<<"$line")
    if [[ -n "$name" && "$day" < "$cutoff" ]]; then
      s3 "$INSTALL_DIR" s3 rm --only-show-errors "s3://${S3_BUCKET}/$(s3_key_prefix)$name" && removed=$((removed + 1))
    fi
  done < <(s3_list)
  [[ $removed -gt 0 ]] && info "S3 上删除了 $removed 个超过 ${S3_RETAIN_DAYS} 天的备份。"
  return 0
}

# ---------------------------------------------------------------------------
# 备份
# ---------------------------------------------------------------------------

fail_backup() {
  tg_message "❌ SaviorBill 备份失败（$(hostname)）：$1"
  die "$1"
}

# pack_dir 源目录 输出文件 [tar 参数…]；目录不存在时不生成文件。
pack_dir() {
  local src="$1" out="$2" rc=0
  shift 2
  [[ -d "$src" ]] || return 0
  tar --warning=no-file-changed -czf "$out" "$@" -C "$src" . || rc=$?
  [[ $rc -lt 2 ]] || fail_backup "打包 $src 失败（tar 退出码 $rc）。"
}

do_backup() {
  require_root
  check_stack
  take_lock
  log INFO "=== 开始备份 ==="

  local cid user name ts work final pgver
  cid=$(compose ps -q db 2>/dev/null | head -n 1) || true
  [[ -n "$cid" ]] || fail_backup "数据库容器（服务 db）没有运行。"
  read -r user name <<<"$(db_identity "$cid")"
  resolve_data_dirs
  ts=$(date +%Y-%m-%d_%H_%M_%S)
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  work=$(mktemp -d "$BACKUP_DIR/.work.XXXXXX")
  TMP_DIRS+=("$work")

  info "导出数据库 ${BOLD}$name${RESET}…"
  if ! docker exec "$cid" pg_dump -U "$user" -d "$name" --no-owner 2>"$work/pg_dump.err" | gzip -6 >"$work/database.sql.gz"; then
    fail_backup "数据库导出失败：$(head -c 300 "$work/pg_dump.err")"
  fi
  rm -f "$work/pg_dump.err"
  gzip -t "$work/database.sql.gz" || fail_backup "数据库导出文件损坏。"
  pgver=$(docker exec "$cid" postgres -V | sed -n 's/.* \([0-9][0-9.]*\).*/\1/p')
  ok "数据库导出完成（$(human_size "$(file_size "$work/database.sql.gz")")）"

  info "打包数据目录 $DATA_DIR…"
  local excludes=()
  [[ "$INCLUDE_MEDIA" == "true" ]] || excludes+=(--exclude=./media --exclude=./uploads)
  [[ -d "$DATA_DIR" ]] || warn "数据目录不存在：$DATA_DIR"
  pack_dir "$DATA_DIR" "$work/data.tar.gz" "${excludes[@]}"
  if [[ -d "$PRIVATE_DIR" ]]; then
    pack_dir "$PRIVATE_DIR" "$work/private.tar.gz"
  else
    warn "私有目录不存在：$PRIVATE_DIR，这个备份不含主密钥。"
  fi
  local present=() it
  for it in "${STACK_CONFIGS[@]}"; do
    [[ -e "$STACK_DIR/$it" ]] && present+=("$it")
  done
  [[ ${#present[@]} -gt 0 ]] && tar -czf "$work/stack.tar.gz" -C "$STACK_DIR" "${present[@]}"
  ok "文件打包完成"

  cat >"$work/meta.env" <<EOF
BACKUP_TOOL_VERSION=$VERSION
CREATED_AT=$ts
HOSTNAME=$(hostname)
APP_VERSION=$(app_version)
DB_USER=$user
DB_NAME=$name
PG_VERSION=$pgver
INCLUDE_MEDIA=$INCLUDE_MEDIA
EOF
  local parts=()
  for it in database.sql.gz data.tar.gz private.tar.gz stack.tar.gz meta.env; do
    [[ -f "$work/$it" ]] && parts+=("$it")
  done
  (cd "$work" && sha256sum "${parts[@]}" >SHA256SUMS)

  final="$BACKUP_DIR/${ARCHIVE_PREFIX}${ts}.tar.gz"
  tar -czf "$final.part" -C "$work" "${parts[@]}" SHA256SUMS || fail_backup "生成备份文件失败。"
  gzip -t "$final.part" || fail_backup "备份文件校验失败。"

  if [[ -n "$ENCRYPT_PUBLIC_KEY" ]]; then
    install_age || fail_backup "安装 age 失败，无法加密。"
    age -r "$ENCRYPT_PUBLIC_KEY" -o "$final.age" "$final.part" || fail_backup "加密失败。"
    rm -f "$final.part"
    final="$final.age"
  else
    mv -f "$final.part" "$final"
  fi
  chmod 600 "$final"
  local size
  size=$(file_size "$final")
  ok "备份完成：${BOLD}$final${RESET}（$(human_size "$size")）"
  log INFO "备份完成 $final $size"

  upload_backup "$final" "$size" "$name" "$pgver"
  cleanup_local
  log INFO "=== 备份结束 ==="
}

upload_backup() {
  local file="$1" size="$2" name="$3" pgver="$4" caption
  caption=$(printf 'SaviorBill 备份\n主机：%s\n版本：%s\n数据库：%s（PostgreSQL %s）\n大小：%s\n加密：%s' \
    "$(hostname)" "$(app_version)" "$name" "$pgver" "$(human_size "$size")" \
    "$([[ -n "$ENCRYPT_PUBLIC_KEY" ]] && echo 是 || echo 否)")
  case "$UPLOAD_METHOD" in
    telegram)
      tg_ready || {
        warn "Telegram 没有配置，备份只保存在本机。"
        return 0
      }
      if [[ $size -gt $TG_MAX_BYTES ]]; then
        warn "备份超过 Telegram 的 50 MB 限制，只保存在本机。可以改用 S3，或在设置里不备份媒体文件。"
        tg_message "⚠️ SaviorBill 备份 $(human_size "$size")，超过 Telegram 限制，只保存在服务器上：$file"
      elif tg_document "$file" "$caption"; then
        ok "已发送到 Telegram。"
      else
        warn "发送到 Telegram 失败，备份只保存在本机。"
      fi
      ;;
    s3)
      s3_ready || {
        warn "S3 没有配置，备份只保存在本机。"
        return 0
      }
      info "上传到 S3…"
      if s3_upload "$file"; then
        ok "已上传到 s3://${S3_BUCKET}/$(s3_key_prefix)$(basename "$file")"
        tg_message "✅ $caption"$'\n'"已上传到 S3：$(s3_key_prefix)$(basename "$file")"
        s3_cleanup
      else
        warn "上传到 S3 失败，备份只保存在本机。"
        tg_message "❌ SaviorBill 备份上传 S3 失败（$(hostname)），文件在服务器上：$file"
      fi
      ;;
    *) ;;
  esac
}

cleanup_local() {
  [[ "${RETAIN_DAYS:-0}" -gt 0 ]] || return 0
  local old=()
  mapfile -t old < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name "${ARCHIVE_PREFIX}*" -mtime "+$((RETAIN_DAYS - 1))")
  [[ ${#old[@]} -gt 0 ]] || return 0
  rm -f "${old[@]}"
  info "本机删除了 ${#old[@]} 个超过 ${RETAIN_DAYS} 天的备份。"
}

# ---------------------------------------------------------------------------
# 恢复
# ---------------------------------------------------------------------------

# 选择备份文件，结果写到 PICKED（本机路径）。
pick_backup() {
  PICKED=""
  echo
  echo "从哪里恢复？"
  echo "  1) 本机备份目录（$BACKUP_DIR）"
  echo "  2) S3"
  echo "  3) 指定文件路径"
  echo "  0) 返回"
  local c
  ask c "选择"
  case "$c" in
    1)
      local files=() f i=1
      mapfile -t files < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name "${ARCHIVE_PREFIX}*" -printf '%T@ %p\n' 2>/dev/null | sort -rn | cut -d' ' -f2-)
      [[ ${#files[@]} -gt 0 ]] || {
        warn "本机没有备份。"
        return 1
      }
      for f in "${files[@]}"; do
        printf '  %2d) %s %s\n' "$i" "$(basename "$f")" "${GRAY}$(human_size "$(file_size "$f")")${RESET}"
        i=$((i + 1))
      done
      ask c "序号"
      [[ "$c" =~ ^[0-9]+$ && $c -ge 1 && $c -le ${#files[@]} ]] || return 1
      PICKED="${files[$((c - 1))]}"
      ;;
    2)
      s3_ready || {
        warn "S3 没有配置。"
        return 1
      }
      local lines=() line i=1 name
      mapfile -t lines < <(s3_list)
      [[ ${#lines[@]} -gt 0 ]] || {
        warn "S3 上没有备份。"
        return 1
      }
      for line in "${lines[@]}"; do
        printf '  %2d) %s %s\n' "$i" "$(awk '{print $4}' <<<"$line")" "${GRAY}$(human_size "$(awk '{print $3}' <<<"$line")")${RESET}"
        i=$((i + 1))
      done
      ask c "序号"
      [[ "$c" =~ ^[0-9]+$ && $c -ge 1 && $c -le ${#lines[@]} ]] || return 1
      name=$(awk '{print $4}' <<<"${lines[$((c - 1))]}")
      mkdir -p "$BACKUP_DIR"
      info "从 S3 下载 $name…"
      s3_download "$name" "$BACKUP_DIR" || {
        err "下载失败。"
        return 1
      }
      PICKED="$BACKUP_DIR/$name"
      ;;
    3)
      ask PICKED "备份文件路径"
      [[ -f "$PICKED" ]] || {
        err "文件不存在：$PICKED"
        return 1
      }
      ;;
    *) return 1 ;;
  esac
}

# 解开备份到临时目录并核对校验和，目录写到 UNPACKED。
unpack_backup() {
  local file="$1"
  mkdir -p "$BACKUP_DIR"
  UNPACKED=$(mktemp -d "$BACKUP_DIR/.restore.XXXXXX")
  TMP_DIRS+=("$UNPACKED")
  if [[ "$file" == *.age ]]; then
    read_age_private_key
    age -d -i "$AGE_KEY_FILE" "$file" 2>/dev/null | tar -xzf - -C "$UNPACKED" 2>/dev/null ||
      die "解密失败，私钥不对或文件损坏。"
    rm -f "$AGE_KEY_FILE"
    AGE_KEY_FILE=""
  else
    tar -xzf "$file" -C "$UNPACKED" 2>/dev/null || die "解包失败，文件损坏。"
  fi
  [[ -f "$UNPACKED/meta.env" && -f "$UNPACKED/SHA256SUMS" ]] || die "不是本脚本生成的备份。"
  (cd "$UNPACKED" && sha256sum --quiet -c SHA256SUMS) || die "备份内容校验失败。"
}

meta() {
  sed -n "s/^$1=//p" "$UNPACKED/meta.env" | head -n 1
}

# 只恢复数据库时，数据库里的加密数据要用备份当时的主密钥才能解开。
master_key_differs() {
  local cur="$PRIVATE_DIR/secret.key" tmp rc=1
  [[ -f "$cur" && -f "$UNPACKED/private.tar.gz" ]] || return 1
  tmp=$(mktemp -d)
  TMP_DIRS+=("$tmp")
  if tar -xzf "$UNPACKED/private.tar.gz" -C "$tmp" ./secret.key 2>/dev/null; then
    cmp -s "$cur" "$tmp/secret.key" || rc=0
  fi
  return $rc
}

# replace_dir 归档 目标目录 保留目录；原目录整个移到保留目录下，不删除。
replace_dir() {
  local archive="$1" target="$2" keep="$3"
  [[ -f "$archive" ]] || return 0
  if [[ -e "$target" ]]; then
    mv "$target" "$keep/$(basename "$target")"
  fi
  mkdir -p "$target"
  tar -xzf "$archive" -C "$target"
}

restore_files() {
  local keep
  keep="$STACK_DIR/.pre-restore-$(date +%Y%m%d_%H%M%S)"
  mkdir -p "$keep"
  replace_dir "$UNPACKED/data.tar.gz" "$DATA_DIR" "$keep"
  replace_dir "$UNPACKED/private.tar.gz" "$PRIVATE_DIR" "$keep"
  chmod 700 "$PRIVATE_DIR" 2>/dev/null || true

  # 备份不含媒体时沿用现有的媒体目录，否则恢复后图片和上传文件会全部丢失。
  if [[ "$(meta INCLUDE_MEDIA)" != "true" ]]; then
    local m old_data
    old_data="$keep/$(basename "$DATA_DIR")"
    for m in media uploads; do
      [[ -e "$old_data/$m" && ! -e "$DATA_DIR/$m" ]] && mv "$old_data/$m" "$DATA_DIR/$m"
    done
  fi

  # 编排目录的配置只在缺失时还原；现有的保持不动，备份里的版本放在旁边供对照。
  if [[ -f "$UNPACKED/stack.tar.gz" ]]; then
    local cfg_dir="$keep/stack-from-backup" cfg
    mkdir -p "$cfg_dir"
    tar -xzf "$UNPACKED/stack.tar.gz" -C "$cfg_dir"
    for cfg in "${STACK_CONFIGS[@]}"; do
      if [[ -e "$cfg_dir/$cfg" && ! -e "$STACK_DIR/$cfg" ]]; then
        cp -a "$cfg_dir/$cfg" "$STACK_DIR/$cfg"
        ok "编排目录缺少 $cfg，已从备份还原。"
      fi
    done
    info "备份里的 .env 和编排文件在 $cfg_dir，可以和现在的对照。"
  fi
  ok "文件已恢复，原来的目录移到了 $keep"
}

flush_valkey() {
  compose up -d valkey >/dev/null 2>&1 || return 0
  local vk i
  vk=$(service_container valkey)
  for i in $(seq 1 15); do
    if docker exec "$vk" valkey-cli FLUSHALL >/dev/null 2>&1; then
      ok "已清空 Valkey 缓存。"
      return 0
    fi
    sleep 2
  done
  warn "清空 Valkey 失败，启动后如有异常请手动执行 valkey-cli FLUSHALL。"
}

restore_database() {
  local cid user name dump_ver cur_ver
  compose up -d db >/dev/null 2>&1 || die "数据库容器启动失败。"
  cid=$(compose ps -q db | head -n 1)
  [[ -n "$cid" ]] || die "数据库容器没有启动。"
  read -r user name <<<"$(db_identity "$cid")"
  wait_db_ready "$cid" "$user" || die "数据库没有就绪。"

  dump_ver=$(meta PG_VERSION)
  cur_ver=$(docker exec "$cid" postgres -V | sed -n 's/.* \([0-9][0-9.]*\).*/\1/p')
  if [[ -n "$dump_ver" && "${dump_ver%%.*}" -gt "${cur_ver%%.*}" ]]; then
    warn "备份来自 PostgreSQL $dump_ver，比现在的 $cur_ver 新，导入可能失败。"
    confirm "仍然继续？" || die "已取消。"
  fi

  info "重建数据库 ${BOLD}$name${RESET} 并导入…"
  docker exec "$cid" psql -q -v ON_ERROR_STOP=1 -U "$user" -d postgres \
    -c "DROP DATABASE IF EXISTS \"$name\" WITH (FORCE);" \
    -c "CREATE DATABASE \"$name\" OWNER \"$user\";" >/dev/null
  local errlog="$UNPACKED/psql.err"
  if ! gunzip -c "$UNPACKED/database.sql.gz" |
    docker exec -i "$cid" psql -q -v ON_ERROR_STOP=1 -U "$user" -d "$name" >/dev/null 2>"$errlog"; then
    err "导入失败：$(head -c 500 "$errlog")"
    die "数据库处于半导入状态，请修正后重新恢复。"
  fi
  ok "数据库已恢复。"

  # Valkey 里是缓存、限流和任务队列，跟恢复后的数据库对不上，清空后由服务重建。
  flush_valkey
}

do_restore() {
  require_root
  check_stack
  take_lock
  log INFO "=== 开始恢复 ==="
  resolve_data_dirs
  pick_backup || return 0
  unpack_backup "$PICKED"

  echo
  echo "备份信息："
  echo "  时间：$(meta CREATED_AT)  主机：$(meta HOSTNAME)"
  echo "  版本：$(meta APP_VERSION)  数据库：$(meta DB_NAME)（PostgreSQL $(meta PG_VERSION)）"
  [[ "$(meta INCLUDE_MEDIA)" == "true" ]] || echo "  ${YELLOW}这个备份不含 media、uploads 目录。${RESET}"
  echo
  echo "恢复到："
  echo "  编排目录：$STACK_DIR"
  echo "  数据目录：$DATA_DIR"
  echo "  私有目录：$PRIVATE_DIR"
  echo
  echo "恢复哪些内容？"
  echo "  1) 全部（数据库和文件）"
  echo "  2) 只恢复数据库"
  echo "  3) 只恢复文件（数据目录和私有目录）"
  echo "  0) 取消"
  local scope
  ask scope "选择"
  case "$scope" in
    1 | 2 | 3) ;;
    *) return 0 ;;
  esac

  if [[ "$scope" == "2" ]] && master_key_differs; then
    warn "备份里的主密钥和现在的 secret.key 不同。只恢复数据库后 billing 会因为解不开加密数据而拒绝启动。"
    confirm "改为恢复全部？" && scope=1
  fi

  echo
  warn "恢复会覆盖现有数据，期间服务会停止。"
  confirm "确认恢复 $(basename "$PICKED")？" || return 0

  info "停止服务…"
  compose stop >/dev/null 2>&1 || true

  [[ "$scope" == "1" || "$scope" == "3" ]] && restore_files
  [[ "$scope" == "1" || "$scope" == "2" ]] && restore_database

  info "启动服务…"
  compose up -d >/dev/null 2>&1 || die "启动服务失败，请在编排目录执行 docker compose up -d 查看原因。"
  ok "恢复完成。"
  log INFO "恢复完成 $(basename "$PICKED") scope=$scope"
  tg_message "♻️ SaviorBill 已从备份 $(basename "$PICKED") 恢复（$(hostname)）。"
  info "请登录后台确认：能正常登录、支付渠道和订阅正常。"
}

# ---------------------------------------------------------------------------
# 设置
# ---------------------------------------------------------------------------

settings_menu() {
  local c
  while true; do
    echo
    echo "${BOLD}设置${RESET}"
    echo "  1) 编排目录：${STACK_DIR:-未设置}"
    echo "  2) 备份目录：$BACKUP_DIR"
    echo "  3) 备份媒体文件（media、uploads）：$INCLUDE_MEDIA"
    echo "  4) 上传方式：$UPLOAD_METHOD"
    echo "  5) Telegram"
    echo "  6) S3"
    echo "  7) 加密：$([[ -n "$ENCRYPT_PUBLIC_KEY" ]] && echo 已开启 || echo 未开启)"
    echo "  8) 保留天数：本机 $RETAIN_DAYS 天，S3 $S3_RETAIN_DAYS 天（0 为不清理）"
    echo "  9) 定时备份：${CRON_TIMES:-未开启}"
    echo "  0) 返回"
    ask c "选择"
    case "$c" in
      1)
        ask STACK_DIR "编排目录（docker-compose.yml 所在目录）" "$STACK_DIR"
        has_compose_file "$STACK_DIR" || warn "这个目录里没有编排文件。"
        ;;
      2) ask BACKUP_DIR "备份目录" "$BACKUP_DIR" ;;
      3) confirm "备份媒体文件？" && INCLUDE_MEDIA=true || INCLUDE_MEDIA=false ;;
      4)
        echo "  1) 只保存在本机  2) Telegram  3) S3"
        ask c "选择"
        case "$c" in
          1) UPLOAD_METHOD=none ;;
          2) UPLOAD_METHOD=telegram ;;
          3) UPLOAD_METHOD=s3 ;;
        esac
        ;;
      5) settings_telegram ;;
      6) settings_s3 ;;
      7) settings_encryption ;;
      8)
        ask RETAIN_DAYS "本机保留天数" "$RETAIN_DAYS"
        ask S3_RETAIN_DAYS "S3 保留天数" "$S3_RETAIN_DAYS"
        ;;
      9) settings_schedule ;;
      0) return 0 ;;
    esac
    save_config
  done
}

settings_telegram() {
  echo "用 @BotFather 创建机器人拿到 Token；Chat ID 可以是个人、群组（-100 开头）或频道。"
  local token
  ask_secret token "Bot Token（留空不改）"
  [[ -n "$token" ]] && TG_BOT_TOKEN="$token"
  ask TG_CHAT_ID "Chat ID" "$TG_CHAT_ID"
  ask TG_THREAD_ID "话题 ID（群组话题，没有就留空）" "$TG_THREAD_ID"
  if tg_ready && confirm "发一条测试消息？"; then
    tg_message "✅ sb-backup 测试消息（$(hostname)）"
  fi
  return 0
}

settings_s3() {
  echo "支持 AWS S3、Cloudflare R2、MinIO 等兼容 S3 的存储。"
  ask S3_ENDPOINT "Endpoint（例：https://<账号>.r2.cloudflarestorage.com）" "$S3_ENDPOINT"
  ask S3_REGION "Region（R2 填 auto）" "$S3_REGION"
  ask S3_BUCKET "Bucket" "$S3_BUCKET"
  ask S3_PREFIX "目录前缀（多台服务器共用一个 bucket 时区分，可留空）" "$S3_PREFIX"
  ask S3_ACCESS_KEY "Access Key" "$S3_ACCESS_KEY"
  local secret
  ask_secret secret "Secret Key（留空不改）"
  [[ -n "$secret" ]] && S3_SECRET_KEY="$secret"
  if s3_ready && confirm "测试连接？"; then
    if s3 "$INSTALL_DIR" s3 ls "s3://${S3_BUCKET}/" >/dev/null; then ok "连接正常。"; else err "连接失败，检查上面的输出。"; fi
  fi
  return 0
}

settings_encryption() {
  echo "加密用 age：服务器上只保存公钥，恢复时再输入私钥。备份里有主密钥和数据库，强烈建议开启。"
  echo "  1) 生成新的密钥对  2) 使用已有公钥  3) 关闭加密  0) 返回"
  local c key
  ask c "选择"
  case "$c" in
    1)
      install_age || {
        err "安装 age 失败。"
        return 0
      }
      key=$(age-keygen 2>/dev/null)
      ENCRYPT_PUBLIC_KEY=$(age-keygen -y <<<"$key")
      echo
      echo "${YELLOW}${BOLD}请立刻把下面的私钥保存到服务器以外的地方（密码管理器等）。${RESET}"
      echo "${YELLOW}丢了它，加密的备份就无法恢复；本脚本不会保存私钥。${RESET}"
      echo
      grep '^AGE-SECRET-KEY-' <<<"$key"
      echo
      read -rp "保存好后按回车继续…" _ || true
      clear 2>/dev/null || true
      ok "加密已开启，公钥：$ENCRYPT_PUBLIC_KEY"
      ;;
    2)
      ask ENCRYPT_PUBLIC_KEY "age 公钥（age1…）"
      [[ "$ENCRYPT_PUBLIC_KEY" == age1* ]] || {
        err "不是 age 公钥。"
        ENCRYPT_PUBLIC_KEY=""
      }
      ;;
    3) ENCRYPT_PUBLIC_KEY="" ;;
  esac
  return 0
}

settings_schedule() {
  echo "按服务器本地时间（$(date +%Z)）每天备份，多个时间用空格隔开，例：03:00 15:00；输入 off 关闭。"
  local times lines="" t h m
  ask times "时间" "${CRON_TIMES:-03:00}"
  if [[ "$times" == "off" ]]; then
    CRON_TIMES=""
    rm -f "$CRON_FILE"
    ok "已关闭定时备份。"
    return 0
  fi
  for t in $times; do
    [[ "$t" =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]] || {
      err "时间格式不对：$t"
      return 0
    }
    h=$((10#${BASH_REMATCH[1]}))
    m=$((10#${BASH_REMATCH[2]}))
    lines+="$m $h * * * root $SYMLINK_PATH backup >>$INSTALL_DIR/logs/cron.log 2>&1"$'\n'
  done
  CRON_TIMES="$times"
  {
    echo "# sb-backup-restore 定时备份，由 sb-backup 维护。"
    echo "SHELL=/bin/bash"
    echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
    printf '%s' "$lines"
  } >"$CRON_FILE"
  chmod 644 "$CRON_FILE"
  ok "已设置每天 $times 自动备份。"
}

# ---------------------------------------------------------------------------
# 安装与菜单
# ---------------------------------------------------------------------------

installed() {
  [[ -x "$INSTALL_DIR/backup-restore.sh" && -e "$SYMLINK_PATH" ]]
}

do_install() {
  require_root
  mkdir -p "$INSTALL_DIR/logs" "$BACKUP_DIR"
  chmod 700 "$INSTALL_DIR" "$BACKUP_DIR"
  local self
  self=$(readlink -f "$0")
  [[ "$self" == "$INSTALL_DIR/backup-restore.sh" ]] || install -m 700 "$self" "$INSTALL_DIR/backup-restore.sh"
  ln -sfn "$INSTALL_DIR/backup-restore.sh" "$SYMLINK_PATH"
  if [[ -z "$STACK_DIR" ]] || ! has_compose_file "$STACK_DIR"; then
    STACK_DIR=$(detect_stack_dir) || STACK_DIR=""
  fi
  save_config
  ok "已安装到 $INSTALL_DIR，之后用 ${BOLD}sb-backup${RESET} 打开菜单。"
  if [[ -n "$STACK_DIR" ]]; then
    info "编排目录：$STACK_DIR"
  else
    warn "没有找到 SaviorBill 的编排目录，请在“设置”里填写。"
  fi
}

show_status() {
  local last
  last=$(find "$BACKUP_DIR" -maxdepth 1 -type f -name "${ARCHIVE_PREFIX}*" -printf '%T@ %f\n' 2>/dev/null | sort -rn | head -n 1 | cut -d' ' -f2-) || true
  echo "${BOLD}SaviorBill 备份与恢复${RESET} v$VERSION"
  echo "  编排目录：${STACK_DIR:-${YELLOW}未设置${RESET}}"
  echo "  上传方式：$UPLOAD_METHOD    加密：$([[ -n "$ENCRYPT_PUBLIC_KEY" ]] && echo 已开启 || echo "${YELLOW}未开启${RESET}")    定时：${CRON_TIMES:-未开启}"
  echo "  最近备份：${last:-无}"
}

main_menu() {
  local c
  while true; do
    echo
    show_status
    echo
    echo "  1) 立即备份"
    echo "  2) 从备份恢复"
    echo "  3) 设置"
    echo "  4) 查看日志"
    echo "  0) 退出"
    ask c "选择"
    case "$c" in
      1) (trap on_exit EXIT; do_backup) || true; pause ;;
      2) (trap on_exit EXIT; do_restore) || true; pause ;;
      3) settings_menu ;;
      4)
        tail -n 40 "$LOG_FILE" 2>/dev/null || echo "还没有日志。"
        pause
        ;;
      0) exit 0 ;;
    esac
  done
}

main() {
  load_config
  case "${1:-menu}" in
    install) do_install ;;
    backup) do_backup ;;
    restore) do_restore ;;
    menu)
      require_root
      installed || do_install
      main_menu
      ;;
    *)
      echo "用法：sb-backup [menu|backup|restore|install]"
      REPORTED=true
      exit 2
      ;;
  esac
}

main "$@"
