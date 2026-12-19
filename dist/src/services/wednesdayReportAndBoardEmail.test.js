"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const emailAutomationService_1 = require("./emailAutomationService");
const helpers_1 = require("../utils/helpers");
function makeWeeklyReportAutomation(lastSentAt = '') {
    return {
        id: 'weekly-shop-floor-report',
        name: 'Weekly shop-floor accountability report',
        systemKey: 'weekly-shop-floor-report',
        enabled: true,
        frequency: 'weekly',
        interval: 1,
        dayOfWeek: 3,
        hour: 7,
        recipients: '',
        subject: 'Wednesday Shop Floor Accountability Report',
        body: '',
        lastSentAt,
    };
}
function makeHourlyReminderAutomation(lastSentAt = '') {
    return {
        id: 'shop-floor-reminders',
        name: 'Shop-floor task reminders',
        systemKey: 'shop-floor-reminders',
        enabled: true,
        frequency: 'hourly',
        interval: 1,
        dayOfWeek: 1,
        hour: 8,
        recipients: '',
        subject: '',
        body: '',
        lastSentAt,
    };
}
(0, node_test_1.default)('Wednesday report is due at 07:00 EAT and catches up later on Wednesday if missed, but never duplicates or runs on other days', () => {
    const automation = makeWeeklyReportAutomation('2026-12-09T04:05:00.000Z'); // Previous Wednesday 07:05 EAT
    // Tuesday 2026-12-15 07:05 EAT (04:05 UTC) -> false
    strict_1.default.equal((0, emailAutomationService_1.isDue)(automation, new Date('2026-12-15T04:05:00.000Z')), false);
    // Wednesday 2026-12-16 06:59 EAT (03:59 UTC) -> false (before 7 AM)
    strict_1.default.equal((0, emailAutomationService_1.isDue)(automation, new Date('2026-12-16T03:59:00.000Z')), false);
    // Wednesday 2026-12-16 07:05 EAT (04:05 UTC) -> true (on-time 7 AM slot)
    strict_1.default.equal((0, emailAutomationService_1.isDue)(automation, new Date('2026-12-16T04:05:00.000Z')), true);
    // Wednesday 2026-12-16 08:30 EAT (05:30 UTC) -> true (catch-up after LiteSpeed/cPanel sleep)
    strict_1.default.equal((0, emailAutomationService_1.isDue)(automation, new Date('2026-12-16T05:30:00.000Z')), true);
    // Wednesday 2026-12-16 14:15 EAT (11:15 UTC) -> true (afternoon catch-up if morning failed)
    strict_1.default.equal((0, emailAutomationService_1.isDue)(automation, new Date('2026-12-16T11:15:00.000Z')), true);
    // Wednesday 2026-12-16 09:00 EAT after already sent at 07:05 EAT same day -> false (no duplicate!)
    const alreadySentToday = makeWeeklyReportAutomation('2026-12-16T04:05:00.000Z');
    strict_1.default.equal((0, emailAutomationService_1.isDue)(alreadySentToday, new Date('2026-12-16T06:00:00.000Z')), false);
    // Thursday 2026-12-17 07:05 EAT (04:05 UTC) -> false
    strict_1.default.equal((0, emailAutomationService_1.isDue)(automation, new Date('2026-12-17T04:05:00.000Z')), false);
});
(0, node_test_1.default)('Wednesday 07:00 EAT exclusivity suppresses other automations while allowing them at 08:00+ EAT', () => {
    const reminder = makeHourlyReminderAutomation('2026-12-15T14:00:00.000Z');
    // Wednesday 07:15 EAT -> suppressed
    strict_1.default.equal((0, emailAutomationService_1.isDue)(reminder, new Date('2026-12-16T04:15:00.000Z')), false);
    // Wednesday 08:15 EAT -> allowed
    strict_1.default.equal((0, emailAutomationService_1.isDue)(reminder, new Date('2026-12-16T05:15:00.000Z')), true);
});
(0, node_test_1.default)('normalizeBoardLogRecipients preserves all configured recipients and always includes primary board log mailbox', () => {
    strict_1.default.equal((0, helpers_1.normalizeBoardLogRecipients)(''), helpers_1.HARDCODED_BOARD_LOG_NOTIFICATION_EMAIL);
    strict_1.default.equal((0, helpers_1.normalizeBoardLogRecipients)(null), helpers_1.HARDCODED_BOARD_LOG_NOTIFICATION_EMAIL);
    const normalized = (0, helpers_1.normalizeBoardLogRecipients)('Sharon@UrbanVibeInteriorDesign.co.ke, candy@urbanvibeinteriordesign.co.ke; invalid-token, sharon@urbanvibeinteriordesign.co.ke');
    strict_1.default.equal(normalized, `${helpers_1.HARDCODED_BOARD_LOG_NOTIFICATION_EMAIL}, sharon@urbanvibeinteriordesign.co.ke, candy@urbanvibeinteriordesign.co.ke`);
});
