# SaviorBill 备份与恢复

`backup-restore.sh` 备份和恢复一套 SaviorBill 的 Docker Compose 栈，不限部署方式
（`setup.sh`、1Panel 或自己写的编排都可以）。思路参考
[distillium/remnawave-backup-restore](https://github.com/distillium/remnawave-backup-restore)（MIT）。

备份内容：

- 数据库：`db` 服务里用 `pg_dump` 导出，用户和库名取自容器的 `POSTGRES_USER`、`POSTGRES_DB`。
- 数据目录和私有目录：billing 容器挂载到 `/app/data`、`/app/private` 的宿主机目录，
  编排里改过 `DATA_HOST_DIR`、`PRIVATE_DATA_HOST_DIR` 也能找到。私有目录里有主密钥 `secret.key`。
- 编排目录里的 `.env`、编排文件、`Caddyfile` 和 `caddy.d/`。

Valkey 只有缓存和队列，不备份；恢复数据库后会清空。

## 安装

以 root 执行：

```sh
curl -fsSLo /tmp/backup-restore.sh https://raw.githubusercontent.com/<仓库>/master/deploy/sb-backup-restore/backup-restore.sh
bash /tmp/backup-restore.sh install
sb-backup
```

脚本安装到 `/opt/sb-backup-restore`，配置在 `config.env`（权限 600），备份默认放在 `backup/`，
日志在 `logs/`。安装时按运行中 billing 容器的 compose 标签找编排目录，找不到时再试
`/opt/saviorbill` 和 `/opt/1panel/docker/compose/saviorbill`。

## 设置

`sb-backup` → 设置：

- **编排目录**：`docker-compose.yml` 所在目录，自动找到的不对时在这里改。
- **加密**：备份里有主密钥和整个数据库，强烈建议开启。选“生成新的密钥对”后私钥只显示一次，
  请保存到服务器以外的地方；服务器上只留公钥，丢了私钥加密的备份就无法恢复。
- **上传方式**：Telegram 单个文件上限 50 MB，超过时只保存在服务器上并发通知；
  备份较大时改用 S3（AWS S3、Cloudflare R2、MinIO 等），或关闭“备份媒体文件”。
  S3 上传用 `amazon/aws-cli` 镜像，宿主机不用安装。
- **保留天数**：服务器和 S3 分别设置，0 为不清理。
- **定时备份**：按服务器本地时间每天执行，可设多个时间，写在 `/etc/cron.d/sb-backup-restore`。

`sb-backup backup` 不交互，可以在升级前手动执行一次。

## 恢复

`sb-backup` → 从备份恢复，从服务器、S3 或指定路径选备份，再选恢复全部、只恢复数据库或只恢复文件：

- 恢复期间整个编排会停止，结束后自动启动；数据库会删除重建，Valkey 会清空。
- 原来的数据目录和私有目录不会删除，而是移到编排目录下的 `.pre-restore-<时间>/`，
  确认无误后再手动删除。备份不含媒体文件时，现有的 `media/`、`uploads/` 保持不动。
- `.env` 和编排文件只在缺失时从备份还原；否则备份里的版本放在
  `.pre-restore-<时间>/stack-from-backup/`，供对照。
- 只恢复数据库时，如果备份里的主密钥和现在的不同，脚本会提示改为恢复全部，
  否则 billing 因解不开加密数据而拒绝启动。
- 迁移到新服务器：先按部署文档建好编排并启动一次，再安装脚本，选“恢复全部”。
