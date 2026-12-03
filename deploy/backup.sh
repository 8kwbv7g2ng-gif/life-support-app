#!/usr/bin/env sh
# データベースのバックアップ（backups/ に日付付きで保存し、14 日より古いものを消す）
#   ./deploy/backup.sh
# 戻すとき: gunzip -c backups/life_support-YYYYmmdd-HHMM.sql.gz | ./deploy/prod.sh exec -T db psql -U life -d life_support
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
f="backups/life_support-$(date +%Y%m%d-%H%M).sql.gz"
./deploy/prod.sh exec -T db pg_dump -U life -d life_support --clean --if-exists | gzip > "$f"
chmod 600 "$f"
find backups -name 'life_support-*.sql.gz' -mtime +14 -delete
echo "保存しました: $f"
