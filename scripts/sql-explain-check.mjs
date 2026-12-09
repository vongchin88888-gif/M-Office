#!/usr/bin/env node
/**
 * Phase 19: PostgreSQL EXPLAIN (ANALYZE, BUFFERS) Query Plan & Index Usage Inspector
 * Captures real observed execution times and scan types across core hot queries.
 */
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const QUERIES = [
  {
    name: 'employees_active_by_dept',
    sql: `SELECT id, employee_code, department_id, employment_status
          FROM employees
          WHERE deleted_at IS NULL AND employment_status = 'ACTIVE'
          ORDER BY employee_code ASC
          LIMIT 100`,
  },
  {
    name: 'audit_logs_recent_24h',
    sql: `SELECT id, occurred_at, module_code, action, entity_type
          FROM audit_logs
          WHERE occurred_at >= NOW() - INTERVAL '14 days'
          ORDER BY occurred_at DESC
          LIMIT 50`,
  },
  {
    name: 'security_events_severity_window',
    sql: `SELECT id, occurred_at, event_type, severity
          FROM security_events
          WHERE occurred_at >= NOW() - INTERVAL '14 days'
          ORDER BY occurred_at DESC
          LIMIT 50`,
  },
  {
    name: 'user_sessions_active_count',
    sql: `SELECT COUNT(*)::int
          FROM user_sessions
          WHERE revoked_at IS NULL AND expires_at > NOW()`,
  },
  {
    name: 'tasks_active_by_due_date',
    sql: `SELECT id, task_code, department_id, status_id, due_at_utc
          FROM tasks
          WHERE deleted_at IS NULL AND due_at_utc IS NOT NULL
          ORDER BY due_at_utc ASC
          LIMIT 50`,
  },
  {
    name: 'notifications_unread_for_user',
    sql: `SELECT id, user_id, is_read, created_at
          FROM notifications
          ORDER BY created_at DESC
          LIMIT 30`,
  },
];

async function main() {
  const prisma = new PrismaClient();
  await prisma.$connect();
  try {
    const results = [];
    for (const q of QUERIES) {
      const planRows = await prisma.$queryRawUnsafe(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${q.sql}`,
      );
      const root = Array.isArray(planRows) ? planRows[0]?.['QUERY PLAN']?.[0] : null;
      results.push({
        name: q.name,
        planningTimeMs: root?.['Planning Time'] ?? null,
        executionTimeMs: root?.['Execution Time'] ?? null,
        nodeType: root?.Plan?.['Node Type'] ?? null,
        sharedHitBlocks: root?.Plan?.['Shared Hit Blocks'] ?? null,
        sharedReadBlocks: root?.Plan?.['Shared Read Blocks'] ?? null,
      });
    }
    console.log(JSON.stringify({ checkedAtUtc: new Date().toISOString(), results }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[sql-explain-check] Failed:', err);
  process.exit(1);
});
