import cron from 'node-cron';
import { syncDueOccurrences } from '../utils/paymentOccurrences.js';
import { todayString } from '../utils/schedule.js';

// Every day at midnight (server local time): record the payments that are now due, as UNPAID
// occurrences, so each has a stored identity and history. It never marks anything paid and never
// creates a transaction: only the user's "Paid" confirmation does that.
cron.schedule('0 0 * * *', async () => {
  console.log('Running daily payment occurrence scheduler...');
  try {
    const count = await syncDueOccurrences({ today: todayString() });
    console.log(`Payment occurrence scheduler checked ${count} due payment(s).`);
  } catch (error) {
    console.error('Error syncing payment occurrences:', error);
  }
});
