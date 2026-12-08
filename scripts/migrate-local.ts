#!/usr/bin/env bun
/**
 * 阶段 2 本地数据迁移入口（转发至 apps/api/src/cli/migrate-local.ts）。
 * 用法：
 *   bun scripts/migrate-local.ts --prepare
 *   bun scripts/migrate-local.ts --apply [--only id1,id2] [--skip-bg] [--dry-run]
 */
import '../apps/api/src/cli/migrate-local'
