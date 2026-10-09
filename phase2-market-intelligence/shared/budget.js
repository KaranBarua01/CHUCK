// Atomic SQLite UPDATE conditional, not a check-then-increment counter.
// Reservations are conservative: failed job creation may consume one slot.
export async function reserveDaily(db, operation, dailyLimit) {
  if (!db || typeof db.prepare !== 'function' ||
      !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 1000 ||
      typeof operation !== 'string' || !/^[a-z_]{2,24}$/.test(operation)) return false;
  const day = new Date().toISOString().slice(0, 10);
  const result = await db.prepare(`
    INSERT INTO chmi_budget_daily(day_utc, operation, attempted_count, allowed_count, estimated_units)
    VALUES (?, ?, 1, 1, 0)
    ON CONFLICT(day_utc, operation) DO UPDATE SET
      attempted_count = attempted_count + 1,
      allowed_count = allowed_count + 1
    WHERE allowed_count < ?
  `).bind(day, operation, dailyLimit).run();
  return result?.meta?.changes === 1;
}
