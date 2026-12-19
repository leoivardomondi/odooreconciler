import { deleteShopFloorSharedCache, getSettings, getShopFloorSharedCache, saveSettings, saveShopFloorSharedCache } from '../models/repositories';
import { queryOne } from '../models/db';
import { EmailAutomation } from '../models/types';
import { logEvent } from './logService';
import { runWithOdooPriority } from './odooClient';
import { sendMailWithConfig } from './mailTransport';
import { sendDailyMpesaReviewNotification } from './mpesaReviewNotificationService';
import { sendMoOvertimeSuggestion } from './moOvertimeSuggestionService';
import { sendHourlyShopFloorTaskReminders } from './shopFloorTaskReminderService';
import { sendWeeklyShopFloorReport } from './weeklyShopFloorReportService';
import { sendAllOperatorProfileReports } from './operatorProfileReportService';
import { sendDailyMoStockShortageReport } from './moStockShortageReportService';
import { checkAndSendNvidiaApiKeyExpirationReminders } from './nvidiaApiKeyExpirationReminderService';

let timer: NodeJS.Timeout | null = null;
let running = false;
let lastSentWeeklyReportDateKey = '';

function recipients(value: string) {
  return [...new Set(value.split(/[,\n;]/).map((email) => email.trim().toLowerCase()).filter(Boolean))];
}

export function nairobiNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  const rawHour = Number(get('hour'));
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(get('minute')),
    dayOfWeek: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
  };
}

export function isDue(item: EmailAutomation, now = new Date()) {
  if (!item.enabled) return false;
  const local = nairobiNow(now);

  // EXCLUSIVITY RULE: On Wednesday at 7:00 AM Nairobi time, ONLY the weekly-shop-floor-report
  // is permitted to dispatch. All other emails (hourly reminders, daily notifications, custom emails)
  // are strictly suppressed at that exact time to avoid duplications.
  if (local.dayOfWeek === 3 && local.hour === 7 && item.systemKey !== 'weekly-shop-floor-report') {
    return false;
  }

  // GENERAL 7:00 AM GUARD: 7:00 AM is reserved exclusively for the Wednesday Shop Floor Report.
  // No other email automation is allowed to fire at 7:00 AM on any day.
  if (local.hour === 7 && item.systemKey !== 'weekly-shop-floor-report') {
    return false;
  }

  // DEDUPLICATION & CATCH-UP RULE FOR WEEKLY REPORT:
  // Target 7:00 AM EAT on Wednesday, and allow automatic catch-up any time later on
  // Wednesday (>= 7:00 AM EAT) if the server was asleep/restarting at 7:00 AM or a prior
  // attempt failed. Persistent DB claim + log + lastSentAt guarantee strictly one send per Wednesday.
  if (item.systemKey === 'weekly-shop-floor-report') {
    if (local.dayOfWeek !== 3 || local.hour < 7) return false;
    const lastKey = item.lastSentAt ? nairobiNow(new Date(item.lastSentAt)).dateKey : '';
    if (lastKey === local.dateKey || lastSentWeeklyReportDateKey === local.dateKey) {
      return false;
    }
    return true;
  }

  const last = item.lastSentAt ? new Date(item.lastSentAt) : null;
  const elapsedHours = last && Number.isFinite(last.getTime()) ? (now.getTime() - last.getTime()) / 3_600_000 : Infinity;

  if (item.frequency === 'hourly') {
    // Hourly reminders only run during operator shift hours (8:00 AM to 5:00 PM), never before 8:00 AM or on Sunday
    if (local.hour < 8 || local.hour > 17 || local.dayOfWeek === 0) {
      return false;
    }
    return elapsedHours >= Math.max(1, item.interval);
  }

  if (item.systemKey === 'mo-overtime') {
    return local.hour === 16 && local.minute >= 50 && local.minute < 60 && elapsedHours >= 23;
  }

  // Daily/weekly automations are intended to run during their configured
  // Nairobi hour. Do not send a missed run hours later when the next polling
  // cycle happens; that is what caused the overtime email to arrive late.
  if (local.hour !== item.hour) return false;
  if (item.frequency === 'daily') return elapsedHours >= 23 * Math.max(1, item.interval);
  return local.dayOfWeek === item.dayOfWeek && elapsedHours >= 24 * 6.5 * Math.max(1, item.interval);
}

async function dispatch(item: EmailAutomation) {
  const to = recipients(item.recipients);
  switch (item.systemKey) {
    case 'shop-floor-reminders':
      return sendHourlyShopFloorTaskReminders(to);
    case 'weekly-shop-floor-report':
      return runWithOdooPriority('high', () => sendWeeklyShopFloorReport(to, !to.length));
    case 'mpesa-review':
      return sendDailyMpesaReviewNotification(to[0] || '');
    case 'mo-overtime':
      return sendMoOvertimeSuggestion(to[0] || '');
    case 'mo-stock-shortage-report':
      return sendDailyMoStockShortageReport(to);
    default: {
      if (!to.length) throw new Error(`Custom email "${item.name}" needs at least one recipient.`);
      if (!item.subject.trim() || !item.body.trim()) throw new Error(`Custom email "${item.name}" needs a subject and message.`);
      const settings = await getSettings();
      return sendMailWithConfig(settings.mail, {
        to: to.join(', '),
        subject: item.subject.trim(),
        text: item.body,
        html: `<div style="font-family:Arial,sans-serif;white-space:pre-wrap">${item.body.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character] || character)}</div>`,
      });
    }
  }
}

export async function runEmailAutomations(now = new Date()) {
  if (running) return;
  running = true;
  try {
    let settings = await getSettings();
    const local = nairobiNow(now);
    const isWednesdayReportHour = local.dayOfWeek === 3 && local.hour === 7;

    for (const item of settings.mail.automations) {
      // Exclusivity rule: At 7:00 AM on Wednesday, ONLY the weekly-shop-floor-report
      // is permitted to dispatch. All other emails are suppressed at that exact time to avoid duplications.
      if (isWednesdayReportHour && item.systemKey !== 'weekly-shop-floor-report') {
        continue;
      }
      if (!isDue(item, now)) continue;
      let weeklyClaimKey: string | null = null;
      try {
        if (item.systemKey === 'weekly-shop-floor-report') {
          // Cross-process / restart-safe deduplication: check persistent DB claim AND audit logs
          const claimKey = `weekly-report-dispatch:${local.dateKey}`;
          const existingClaim = await getShopFloorSharedCache<{ claimedAt: string }>(claimKey).catch(() => null);
          const existingLog = await queryOne<{ id: number }>(
            `SELECT id FROM logs WHERE message = 'Wednesday Shop Floor report sent' AND substr(created_at, 1, 10) = ? LIMIT 1`,
            [local.dateKey],
          ).catch(() => null);
          if (existingClaim?.data?.claimedAt || existingLog?.id) {
            lastSentWeeklyReportDateKey = local.dateKey;
            continue;
          }
          weeklyClaimKey = claimKey;
          lastSentWeeklyReportDateKey = local.dateKey;
          await saveShopFloorSharedCache(claimKey, { claimedAt: new Date().toISOString() }).catch(() => undefined);
        }
        const result = await dispatch(item);
        if (result && typeof result === 'object' && 'skipped' in result && result.skipped) {
          if (weeklyClaimKey) {
            lastSentWeeklyReportDateKey = '';
            await deleteShopFloorSharedCache(weeklyClaimKey).catch(() => undefined);
          }
          continue;
        }
        if (item.systemKey === 'weekly-shop-floor-report') {
          // Also dispatch individual Shop Floor & Board Log mastery profile PDFs to Leoivard (once per Wednesday)
          const profileClaimKey = `weekly-operator-profiles-dispatch:${local.dateKey}`;
          const existingProfileClaim = await getShopFloorSharedCache<{ claimedAt: string }>(profileClaimKey).catch(() => null);
          if (!existingProfileClaim?.data?.claimedAt) {
            await saveShopFloorSharedCache(profileClaimKey, { claimedAt: new Date().toISOString() }).catch(() => undefined);
            void sendAllOperatorProfileReports().catch((profileErr) => {
              void logEvent('error', 'Weekly operator mastery profile reports failed', {
                error: profileErr instanceof Error ? profileErr.message : String(profileErr),
              }).catch(() => undefined);
            });
          }
        }
        settings = await getSettings();
        settings.mail.automations = settings.mail.automations.map((current) =>
          current.id === item.id ? { ...current, lastSentAt: new Date().toISOString() } : current,
        );
        await saveSettings({
          baseUrl: settings.odoo.baseUrl,
          database: settings.odoo.database,
          username: settings.odoo.username,
          apiKey: '',
          keepExistingApiKey: true,
          mail: settings.mail,
        });
        await logEvent('info', 'Email automation completed', { id: item.id, name: item.name, frequency: item.frequency });
      } catch (error) {
        // If Wednesday report dispatch failed (e.g. transient Odoo or SMTP error), release the claim
        // so the next 5-minute tick or cron trigger retries cleanly instead of locking out the whole day.
        if (weeklyClaimKey) {
          lastSentWeeklyReportDateKey = '';
          await deleteShopFloorSharedCache(weeklyClaimKey).catch(() => undefined);
        }
        await logEvent('error', 'Email automation failed', {
          id: item.id,
          name: item.name,
          error: error instanceof Error ? error.message : String(error),
        }).catch(() => undefined);
      }
    }

    // Check and dispatch 3-stage expiration reminders for NVIDIA API key (30d, 7d, 1d)
    await checkAndSendNvidiaApiKeyExpirationReminders(now).catch((err) => {
      logEvent('error', 'Failed running NVIDIA API key expiration reminder check', {
        error: err instanceof Error ? err.message : String(err),
      }).catch(() => undefined);
    });
  } finally {
    running = false;
  }
}

export function startEmailAutomationInterval() {
  if (timer) return;
  void runWithOdooPriority('background', () => runEmailAutomations()).catch(() => undefined);
  timer = setInterval(
    () => void runWithOdooPriority('background', () => runEmailAutomations()).catch(() => undefined),
    5 * 60 * 1000,
  );
  timer.unref();
}
